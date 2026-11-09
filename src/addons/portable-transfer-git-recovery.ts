/** CP05 durable capture requests: cooperative locking, bounded restart, explicit publication reconciliation. */
import { lstat, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { z } from "zod"
import { contractDigest, contractHash, contractSnapshot, freezeContract } from "../contract-core.js"
import { withProcessLocks } from "../process-locks.js"
import { exportGitStatePackage, parseGitStatePackageExport, recheckGitStatePackageSource, verifyGitStatePackage } from "./portable-transfer-git-package.js"
import { gitTransferInternals } from "./portable-transfer-git.js"
import { portableSnapshotPinSchema, snapshotOwnerInternals, type PortableSnapshotOwner } from "./portable-snapshot-owner.js"

const { safeDirectory, regularBytes, deadline, within } = gitTransferInternals
const { privateDirectory, acquireFileLock, durableJson, syncDirectory, syncTree, decode } = snapshotOwnerInternals
const META = 4 * 1024 * 1024
const captureSchema = z.object({ schema: z.literal("usl-git-state-capture/v1"), requestId: z.string().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/u),
  maxAttempts: z.number().int().min(1).max(16).default(3), ownerSnapshot: portableSnapshotPinSchema.optional() }).passthrough()
const leaseSchema = z.strictObject({ pin: portableSnapshotPinSchema, leaseId: z.string().min(1).max(512),
  expiresAt: z.iso.datetime({ offset: false }), profile: z.literal("COOPERATIVE_FILE_LOCK") })
const leaseEvidenceSchema = z.strictObject({ leaseId: z.string().min(1).max(512), expiresAt: z.iso.datetime({ offset: false }),
  profile: z.literal("COOPERATIVE_FILE_LOCK"), pinDigest: contractHash })
const journalSchema = z.strictObject({ schema: z.literal("usl-git-state-capture-journal/v1"), ownerNamespace: z.string(), requestId: z.string(), requestDigest: contractHash,
  phase: z.enum(["INTENT", "STAGING", "READY", "PUBLISHED", "COMPLETE", "FAILED"]), attempts: z.number().int().min(0).max(16),
  reservedDurationMs: z.number().int().min(0).max(1_200_000), child: z.string().regex(/^usl-git-package-[a-f0-9-]{36}$/u).nullable(),
  packageDigest: contractHash.nullable(), reservation: z.strictObject({ dev: z.string().regex(/^\d+$/u), ino: z.string().regex(/^\d+$/u) }).nullable(),
  ownerSnapshot: portableSnapshotPinSchema.nullable(), ownerLease: leaseEvidenceSchema.nullable(), updatedAt: z.iso.datetime({ offset: false }) })
type Journal = z.infer<typeof journalSchema>
export type GitCaptureCheckpoint = Readonly<{ phase: Journal["phase"]; requestId: string; operationDirectory: string; artifactPath: string }>
export interface GitCaptureContext {
  /** Trusted host provider. JSON cannot supply an owner callback or assert a freeze. */
  readonly owner?: PortableSnapshotOwner
  /** Host instrumentation/fault handling; not evaluated from the JSON request. */
  readonly checkpoint?: (event: GitCaptureCheckpoint) => void | Promise<void>
}
function parse(input: unknown) {
  const { schema, requestId, maxAttempts, ownerSnapshot, ...data } = captureSchema.parse(contractSnapshot(input, META))
  const request = parseGitStatePackageExport({ ...data, schema: "usl-git-state-package-export/v1" })
  if (maxAttempts * request.maxDurationMs > 1_200_000) throw new Error("capture cumulative reserved duration exceeds 20 minutes")
  if (ownerSnapshot && (ownerSnapshot.ownerNamespace !== request.ownerNamespace || ownerSnapshot.scopeDigest !== contractDigest({
    ownerNamespace: request.ownerNamespace, resourceId: ownerSnapshot.resourceId, sourceRoot: resolve(request.sourceRoot), profile: "COOPERATIVE_FILE_LOCK" }))) throw new Error("owner snapshot does not cover this source")
  const requestDigest = contractDigest({ schema, requestId, maxAttempts, ownerSnapshot: ownerSnapshot ?? null, request })
  const key = contractDigest({ ownerNamespace: request.ownerNamespace, requestId }).slice(7)
  return { request, requestId, maxAttempts, ownerSnapshot, requestDigest, operationName: `.usl-git-capture-${key}`, artifactName: `usl-git-capture-${key}` }
}
type Capture = ReturnType<typeof parse>
const exists = async (path: string) => lstat(path).then(() => true, (e: unknown) => { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e })
const remaining = (end: number) => { deadline(end); return Math.max(1, end - Date.now()) }

async function paths(r: Capture, end: number) {
  const parent = await safeDirectory(r.request.destinationParent, end), source = resolve(r.request.sourceRoot)
  if (within(source, parent) || within(parent, source)) throw new Error("source and capture parent must be separate")
  return { parent, operation: join(parent, r.operationName), artifact: join(parent, r.artifactName) }
}
async function readJournal(r: Capture, operation: string, end: number) {
  const value = journalSchema.parse(decode(await regularBytes(join(operation, "operation.json"), META, end)))
  if (value.ownerNamespace !== r.request.ownerNamespace || value.requestId !== r.requestId || value.requestDigest !== r.requestDigest) throw new Error("capture request ID belongs to different inputs")
  if (value.attempts > r.maxAttempts || value.reservedDurationMs !== value.attempts * r.request.maxDurationMs ||
      contractDigest(value.ownerSnapshot) !== contractDigest(r.ownerSnapshot ?? null)) throw new Error("capture budget or snapshot journal differs")
  if (["READY", "PUBLISHED", "COMPLETE"].includes(value.phase) && (!value.child || !value.packageDigest)) throw new Error("incomplete capture publication record")
  if (["READY", "PUBLISHED", "COMPLETE"].includes(value.phase) && r.ownerSnapshot &&
      (!value.ownerLease || value.ownerLease.pinDigest !== contractDigest(r.ownerSnapshot))) throw new Error("missing owner lease publication evidence")
  if (!r.ownerSnapshot && value.ownerLease !== null) throw new Error("owner evidence without a requested snapshot")
  return value
}
async function writeJournal(operation: string, value: Journal) {
  const next = journalSchema.parse({ ...value, updatedAt: new Date().toISOString() })
  await durableJson(join(operation, "operation.json"), next); return next
}
async function assertControlEntries(operation: string) {
  for (const name of await readdir(operation)) {
    if (["writer.lock", "operation.json", "work"].includes(name)) continue
    if (!/^\.usl-state-[a-f0-9-]{36}\.tmp$/u.test(name)) throw new Error("foreign capture control entry")
    const file = join(operation, name), info = await lstat(file)
    if (!info.isFile() || info.isSymbolicLink() || info.uid !== process.getuid?.() || info.nlink !== 1) throw new Error("unsafe capture control temporary file")
    await rm(file) // Only a journal's unfinished atomic-write file, under its held kernel lock.
  }
}
async function clearWork(operation: string, end: number) {
  const work = join(operation, "work")
  if (!await exists(work)) return
  await privateDirectory(work, end)
  // rm never follows nested symlinks, but the root must remain our real directory.
  const before = await lstat(work)
  if (before.dev !== (await lstat(operation)).dev) throw new Error("capture staging crosses a filesystem boundary")
  const pending = [work]; let entries = 0
  while (pending.length) {
    deadline(end)
    const directory = pending.pop()!
    for (const name of await readdir(directory)) {
      if (++entries > 304096) throw new Error("capture cleanup entry budget exceeded")
      const path = join(directory, name), info = await lstat(path)
      if (info.dev !== before.dev || info.uid !== process.getuid?.() || info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || (info.isFile() && info.nlink !== 1)) throw new Error("capture staging contains foreign or special entries")
      if (info.isDirectory()) pending.push(path)
    }
  }
  const current = await lstat(work)
  if (before.dev !== current.dev || before.ino !== current.ino) throw new Error("capture staging identity changed")
  deadline(end); await rm(work, { recursive: true }); await syncDirectory(operation)
}
async function clearReservation(state: Journal, artifact: string, parent: string) {
  if (!state.reservation || !await exists(artifact)) return false
  const info = await lstat(artifact, { bigint: true })
  if (info.dev.toString() !== state.reservation.dev || info.ino.toString() !== state.reservation.ino) return false
  if (!info.isDirectory() || info.isSymbolicLink() || (await readdir(artifact)).length) throw new Error("capture reservation changed; owner inspection required")
  await rmdir(artifact); await syncDirectory(parent); return true
}
async function verify(r: Capture, artifact: string, digest: string, end: number) {
  return verifyGitStatePackage({ schema: "usl-git-state-package-verify/v1", artifactPath: artifact, expectedPackageDigest: digest,
    allowedOwnerNamespace: r.request.ownerNamespace, expectedRepositoryId: r.request.repositoryId, expectedWorktreeId: r.request.worktreeId,
    maxBundleBytes: r.request.maxBundleBytes, maxUncompressedBytes: r.request.maxUncompressedBytes, maxObjects: r.request.maxObjects,
    maxStateBytes: r.request.maxStateBytes, maxStateEntries: r.request.maxStateEntries, maxDurationMs: remaining(end) })
}
function response(checked: Awaited<ReturnType<typeof verify>>, state: Journal, reused: boolean) {
  return freezeContract({ status: "COMPLETE" as const, reused, artifactPath: checked.artifactPath, packageDigest: checked.packageDigest,
    historyPath: checked.historyPath, statePath: checked.statePath, manifest: checked.manifest, requestId: state.requestId,
    attempts: state.attempts, reservedDurationMs: state.reservedDurationMs, ownerSnapshot: state.ownerSnapshot,
    ownerLease: state.ownerLease,
    freshness: "CAPTURE_TIME_ONLY" as const, durability: "FSYNC_PROTOCOL_NOT_POWER_LOSS_CERTIFICATION" as const })
}
async function acquireOwner(r: Capture, context: GitCaptureContext, end: number) {
  if (!r.ownerSnapshot) { if (context.owner) throw new Error("owner provider requires an explicit snapshot pin"); return null }
  if (!context.owner) throw new Error("owner snapshot requires a registered host provider")
  const acquire = context.owner.acquire.bind(context.owner), check = context.owner.assertValid.bind(context.owner), release = context.owner.release.bind(context.owner)
  const lease = await acquire(r.ownerSnapshot, remaining(end))
  try {
    const captured = leaseSchema.parse(contractSnapshot(lease)), leaseDigest = contractDigest(captured)
    if (contractDigest(captured.pin) !== contractDigest(r.ownerSnapshot)) throw new Error("owner lease identity differs")
    const assert = async () => {
      deadline(end)
      if (contractDigest(leaseSchema.parse(contractSnapshot(lease))) !== leaseDigest) throw new Error("owner lease identity changed")
      if (Date.now() >= Date.parse(captured.expiresAt)) throw new Error("owner snapshot lease expired")
      await check(lease); deadline(end)
    }
    const run = context.owner.run.bind(context.owner)
    const evidence = { leaseId: captured.leaseId, expiresAt: captured.expiresAt, profile: captured.profile, pinDigest: contractDigest(captured.pin) }
    await assert(); return { assert, release: () => release(lease), run: <T>(work: () => Promise<T>) => run(lease, work), evidence }
  } catch (error) { await release(lease); throw error }
}

/** Same inputs reuse only a verified COMPLETE result. Partial work restarts within the original attempt budget. */
export async function captureGitStatePackage(input: unknown, context: GitCaptureContext = {}) {
  const r = parse(input), end = Date.now() + r.request.maxDurationMs, checkpoint = context.checkpoint
  const p = await paths(r, end)
  try { await mkdir(p.operation, { mode: 0o700 }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e }
  const lock = await acquireFileLock(p.operation, end)
  let owner: Awaited<ReturnType<typeof acquireOwner>> = null
  try {
    let state: Journal
    if (!await exists(join(p.operation, "operation.json"))) {
      if (await exists(p.artifact) || (await readdir(p.operation)).some(name => name !== "writer.lock" && !/^\.usl-state-[a-f0-9-]{36}\.tmp$/u.test(name))) throw new Error("uninitialized capture control requires owner inspection")
      // Before the first durable intent no payload work is allowed. Only its
      // bounded atomic-write temporaries can be removed under this exact lock.
      await assertControlEntries(p.operation)
      state = await writeJournal(p.operation, { schema: "usl-git-state-capture-journal/v1", ownerNamespace: r.request.ownerNamespace,
        requestId: r.requestId, requestDigest: r.requestDigest, phase: "INTENT", attempts: 0, reservedDurationMs: 0,
        child: null, packageDigest: null, reservation: null, ownerSnapshot: r.ownerSnapshot ?? null, ownerLease: null, updatedAt: new Date().toISOString() })
    } else state = await readJournal(r, p.operation, end)
    await assertControlEntries(p.operation)
    if (state.phase === "COMPLETE") return response(await verify(r, p.artifact, state.packageDigest!, end), state, true)
    await clearReservation(state, p.artifact, p.parent)
    if (await exists(p.artifact)) {
      if (!state.packageDigest || !["READY", "PUBLISHED"].includes(state.phase)) throw new Error("existing capture destination has no matching publication record")
      await verify(r, p.artifact, state.packageDigest, end)
      return freezeContract({ status: "PUBLISHED_UNCONFIRMED" as const, artifactPath: p.artifact,
        requestId: r.requestId, expectedPackageDigest: state.packageDigest, action: "EXPLICIT_CONFIRMATION_REQUIRED" as const })
    }
    if (state.attempts >= r.maxAttempts) throw new Error("capture attempt budget exhausted")
    owner = await acquireOwner(r, context, end)
    const perform = async () => {
      await clearWork(p.operation, end)
      state = await writeJournal(p.operation, { ...state, phase: "STAGING", attempts: state.attempts + 1,
        reservedDurationMs: (state.attempts + 1) * r.request.maxDurationMs, child: null, packageDigest: null, reservation: null, ownerLease: owner?.evidence ?? null })
      const emit = async () => { await checkpoint?.(freezeContract({ phase: state.phase, requestId: r.requestId, operationDirectory: p.operation, artifactPath: p.artifact })); await lock.assertHeld(); await owner?.assert(); deadline(end) }
      const work = join(p.operation, "work")
      await mkdir(work, { mode: 0o700 }); await emit()
      try {
        const result = await exportGitStatePackage({ ...r.request, destinationParent: work, maxDurationMs: remaining(end) })
        await recheckGitStatePackageSource(result, remaining(end)); await owner?.assert()
        await syncTree(result.artifactPath, r.request.maxBundleBytes + 2 * r.request.maxStateBytes + 4 * META, end)
        state = await writeJournal(p.operation, { ...state, phase: "READY", child: basename(result.artifactPath), packageDigest: result.packageDigest })
        await emit()
        await verify(r, result.artifactPath, result.packageDigest, end); await recheckGitStatePackageSource(result, remaining(end))
        await owner?.assert(); await lock.assertHeld()
        await mkdir(p.artifact, { mode: 0o700 }) // Exclusive reservation: never adopt or overwrite an existing destination.
        const reservation = await lstat(p.artifact, { bigint: true })
        state = await writeJournal(p.operation, { ...state, reservation: { dev: reservation.dev.toString(), ino: reservation.ino.toString() } })
        const current = await lstat(p.artifact, { bigint: true })
        if (current.dev !== reservation.dev || current.ino !== reservation.ino || (await readdir(p.artifact)).length) throw new Error("capture destination reservation changed")
        await rename(result.artifactPath, p.artifact); await syncDirectory(p.parent)
        state = await writeJournal(p.operation, { ...state, phase: "PUBLISHED" }); await emit()
        const checked = await verify(r, p.artifact, result.packageDigest, end)
        await recheckGitStatePackageSource(result, remaining(end)); await owner?.assert(); await lock.assertHeld()
        state = await writeJournal(p.operation, { ...state, phase: "COMPLETE", ownerLease: owner?.evidence ?? null })
        await clearWork(p.operation, end)
        await checkpoint?.(freezeContract({ phase: state.phase, requestId: r.requestId, operationDirectory: p.operation, artifactPath: p.artifact }))
        return response(checked, state, false)
      } catch (error) {
        await clearReservation(state, p.artifact, p.parent)
        if (!await exists(p.artifact)) {
          await clearWork(p.operation, end)
          await writeJournal(p.operation, { ...state, phase: "FAILED", child: null, packageDigest: null, reservation: null })
        }
        throw error
      }
    }
    return await withProcessLocks([lock], () => owner ? owner.run(perform) : perform())
  } finally { try { await owner?.release() } finally { await lock.close() } }
}

/** Inspect never repairs a journal or changes a published artifact. A busy writer is not a dead writer. */
export async function inspectGitStateCapture(input: unknown) {
  const r = parse(input), end = Date.now() + Math.min(r.request.maxDurationMs, 30_000), p = await paths(r, end)
  if (!await exists(p.operation)) return freezeContract({ status: "NOT_FOUND" as const })
  let lock: Awaited<ReturnType<typeof acquireFileLock>>
  try { lock = await acquireFileLock(p.operation, end, false) }
  catch (error) { if (String(error).includes("SNAPSHOT_BUSY")) return freezeContract({ status: "BUSY" as const }); throw error }
  try {
    const state = await readJournal(r, p.operation, end)
    if (state.phase === "COMPLETE") return response(await verify(r, p.artifact, state.packageDigest!, end), state, true)
    if (await exists(p.artifact)) {
      const info = await lstat(p.artifact, { bigint: true })
      if (state.reservation && info.dev.toString() === state.reservation.dev && info.ino.toString() === state.reservation.ino) {
        if (!info.isDirectory() || info.isSymbolicLink() || (await readdir(p.artifact)).length) throw new Error("capture reservation changed; owner inspection required")
        return freezeContract({ status: "PARTIAL" as const, phase: "RESERVED_NOT_PUBLISHED", attempts: state.attempts, requestId: r.requestId })
      }
      if (!state.packageDigest) throw new Error("published artifact has no independent journal pin")
      await verify(r, p.artifact, state.packageDigest, end)
      return freezeContract({ status: "PUBLISHED_UNCONFIRMED" as const, artifactPath: p.artifact, expectedPackageDigest: state.packageDigest,
        requestId: r.requestId, attempts: state.attempts })
    }
    return freezeContract({ status: "PARTIAL" as const, phase: state.phase, attempts: state.attempts,
      reservedDurationMs: state.reservedDurationMs, requestId: r.requestId, sourceRecheck: "REQUIRED_BEFORE_NEW_CAPTURE" as const })
  } finally { await lock.close() }
}

/** Explicitly discard only this request's unpublished staging. This does not replenish its retry budget. */
export async function discardGitStateCapture(input: unknown) {
  const r = parse(input), end = Date.now() + r.request.maxDurationMs, p = await paths(r, end)
  const lock = await acquireFileLock(p.operation, end, false)
  try {
    const state = await readJournal(r, p.operation, end)
    if (state.phase === "COMPLETE") throw new Error("published capture cannot be discarded as staging")
    await clearReservation(state, p.artifact, p.parent)
    if (await exists(p.artifact)) throw new Error("published capture cannot be discarded as staging")
    await assertControlEntries(p.operation); await clearWork(p.operation, end); await lock.assertHeld()
    await writeJournal(p.operation, { ...state, phase: "FAILED", child: null, packageDigest: null, reservation: null })
    return freezeContract({ status: "DISCARDED_PARTIAL" as const, attempts: state.attempts, reservedDurationMs: state.reservedDurationMs })
  } finally { await lock.close() }
}

/** Reconcile an already-published result only after an explicit independent digest and a fresh owner lease, if required. */
export async function confirmGitStateCapture(input: unknown, expectedPackageDigest: string, context: GitCaptureContext = {}) {
  contractHash.parse(expectedPackageDigest)
  const r = parse(input), end = Date.now() + r.request.maxDurationMs, p = await paths(r, end)
  const lock = await acquireFileLock(p.operation, end, false); let owner: Awaited<ReturnType<typeof acquireOwner>> = null
  try {
    let state = await readJournal(r, p.operation, end)
    if (!["READY", "PUBLISHED", "COMPLETE"].includes(state.phase) || state.packageDigest !== expectedPackageDigest) throw new Error("published confirmation pin or phase differs")
    const checked = await verify(r, p.artifact, expectedPackageDigest, end)
    if (state.phase !== "COMPLETE") {
      owner = await acquireOwner(r, context, end); await owner?.assert(); await lock.assertHeld()
      state = await writeJournal(p.operation, { ...state, phase: "COMPLETE", ownerLease: owner?.evidence ?? null })
    }
    await clearWork(p.operation, end)
    return response(checked, state, true)
  } finally { try { await owner?.release() } finally { await lock.close() } }
}
