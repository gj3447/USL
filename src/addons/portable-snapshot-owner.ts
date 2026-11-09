/** CP05 owner port and a real cooperative Linux file-lock implementation. */
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { gitTransferInternals } from "./portable-transfer-git.js"
import { withProcessLocks } from "../process-locks.js"

const { safeDirectory, regularBytes, within, deadline } = gitTransferInternals
const text = z.string().min(1).max(512)
export const portableSnapshotPinSchema = z.strictObject({ ownerNamespace: contractIri, resourceId: text,
  revision: text, generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), scopeDigest: contractHash })
export type PortableSnapshotPin = Readonly<z.infer<typeof portableSnapshotPinSchema>>
export interface PortableSnapshotLease {
  readonly pin: PortableSnapshotPin
  readonly leaseId: string
  readonly expiresAt: string
  readonly profile: "COOPERATIVE_FILE_LOCK"
}
export interface PortableSnapshotOwner {
  acquire(pin: PortableSnapshotPin, timeoutMs: number): Promise<PortableSnapshotLease>
  assertValid(lease: PortableSnapshotLease): Promise<void>
  release(lease: PortableSnapshotLease): Promise<void>
  run<T>(lease: PortableSnapshotLease, work: () => Promise<T>): Promise<T>
}
const stateSchema = z.strictObject({ schema: z.literal("usl-cooperative-snapshot-owner/v1"), pin: portableSnapshotPinSchema,
  state: z.enum(["READY", "WRITE_IN_PROGRESS"]), writeId: z.string().uuid().nullable() })
const sameInode = (a: Awaited<ReturnType<typeof lstat>>, b: Awaited<ReturnType<typeof lstat>>) => a.dev === b.dev && a.ino === b.ino
const duration = (value: number) => { if (!Number.isSafeInteger(value) || value < 1 || value > 300_000) throw new Error("snapshot duration must be 1..300000 ms"); return value }
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))

async function privateDirectory(path: string, end: number) {
  const root = await safeDirectory(path, end), info = await lstat(root)
  if (process.platform !== "linux" || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error("snapshot control requires a private owner-owned Linux directory")
  return info
}
async function syncDirectory(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try { await handle.sync() } finally { await handle.close() }
}
async function durableJson(path: string, value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value) + "\n")
  if (bytes.length > 4 * 1024 * 1024) throw new Error("snapshot control metadata exceeds budget")
  const temp = join(dirname(path), `.usl-state-${randomUUID()}.tmp`)
  const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  try { await file.writeFile(bytes); await file.sync() } finally { await file.close() }
  try { await rename(temp, path); await syncDirectory(dirname(path)) }
  finally { await rm(temp, { force: true }) }
}

/** A child acquires flock on the parent's open file description; no PID-age guessing or stale-lock unlinking. */
async function acquireFileLock(directory: string, end: number, create = true) {
  let lastClock = Date.now()
  const monotonicEnd = performance.now() + Math.max(0, end - lastClock)
  const checkTime = () => {
    const now = Date.now()
    if (now < lastClock) throw new Error("snapshot clock regressed")
    lastClock = now
    if (performance.now() >= monotonicEnd) throw new Error("snapshot duration budget exceeded")
    deadline(end)
  }
  const directoryStat = await privateDirectory(directory, end), path = join(directory, "writer.lock")
  const handle = await open(path, constants.O_RDWR | (create ? constants.O_CREAT : 0) | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  let closed = false
  const close = async () => { if (!closed) { closed = true; await handle.close() } }
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.nlink !== 1 || opened.uid !== process.getuid?.() || (opened.mode & 0o077)) throw new Error("invalid snapshot lock file")
    checkTime()
    await new Promise<void>((done, reject) => {
      const child = spawn("/usr/bin/flock", ["--exclusive", "--nonblock", "--conflict-exit-code", "73", "3"],
        { stdio: ["ignore", "ignore", "ignore", handle.fd], env: { PATH: "/usr/bin:/bin", LC_ALL: "C" } })
      let failure: Error | undefined
      const timer = setTimeout(() => { failure = new Error("snapshot lock deadline exceeded"); child.kill("SIGKILL") }, Math.max(1, Math.min(3000, end - Date.now())))
      child.once("error", () => { failure = new Error("snapshot lock requires util-linux flock") })
      child.once("close", code => { clearTimeout(timer); if (failure) reject(failure); else if (code === 0) done(); else reject(new Error(code === 73 ? "SNAPSHOT_BUSY" : "snapshot lock unavailable")) })
    })
    const assertHeld = async () => {
      checkTime()
      if (closed || !sameInode(directoryStat, await privateDirectory(directory, end)) || !sameInode(opened, await lstat(path))) throw new Error("snapshot lock identity changed")
    }
    await assertHeld()
    return { assertHeld, close, descriptor: () => { if (closed) throw new Error("subprocess lifetime lock is closed"); checkTime(); return handle.fd } }
  } catch (error) { await close(); throw error }
}

/** Sync a bounded tree without following links. Filesystem durability still depends on its fsync contract. */
async function syncTree(root: string, maxBytes: number, end: number) {
  let total = 0, entries = 0
  const walk = async (path: string) => {
    deadline(end)
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (++entries > 30_000) throw new Error("snapshot sync entry budget exceeded")
      const child = join(path, entry.name), info = await lstat(child)
      if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) throw new Error("snapshot sync rejects special files")
      if (info.isDirectory()) await walk(child)
      else {
        total += info.size; if (total > maxBytes) throw new Error("snapshot sync byte budget exceeded")
        const file = await open(child, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
        try { if (!sameInode(info, await file.stat())) throw new Error("snapshot file changed during sync"); await file.sync() } finally { await file.close() }
      }
    }
    await syncDirectory(path)
  }
  await walk(root)
}

/** All writers of this owner must use mutate. Other processes, live databases and filesystem snapshots are not covered. */
export async function openCooperativeSnapshotOwner(input: unknown) {
  const options = z.strictObject({ controlDirectory: z.string().min(1).max(4096), sourceRoot: z.string().min(1).max(4096),
    ownerNamespace: contractIri, resourceId: text, initialRevision: text.optional() }).parse(contractSnapshot(input))
  const initialEnd = Date.now() + 30_000
  const sourceRoot = await safeDirectory(options.sourceRoot, initialEnd), sourceIdentity = await lstat(sourceRoot)
  await safeDirectory(dirname(options.controlDirectory), initialEnd)
  if (within(sourceRoot, options.controlDirectory) || within(options.controlDirectory, sourceRoot)) throw new Error("owner control and source roots must be separate")
  try { await mkdir(options.controlDirectory, { mode: 0o700 }) } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error }
  const directory = await safeDirectory(options.controlDirectory, initialEnd), statePath = join(directory, "owner.json")
  const scopeDigest = contractDigest({ ownerNamespace: options.ownerNamespace, resourceId: options.resourceId, sourceRoot, profile: "COOPERATIVE_FILE_LOCK" })
  const read = async () => {
    const value = stateSchema.parse(decode(await regularBytes(statePath, 65536, Date.now() + 30_000)))
    if (value.pin.ownerNamespace !== options.ownerNamespace || value.pin.resourceId !== options.resourceId || value.pin.scopeDigest !== scopeDigest) throw new Error("snapshot owner identity mismatch")
    return value
  }
  const setup = await acquireFileLock(directory, initialEnd)
  try {
    try { await lstat(statePath); await read() }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      if (options.initialRevision === undefined) throw new Error("new snapshot owner requires an initial revision")
      await durableJson(statePath, { schema: "usl-cooperative-snapshot-owner/v1", pin: { ownerNamespace: options.ownerNamespace, resourceId: options.resourceId,
        revision: options.initialRevision, generation: 1, scopeDigest }, state: "READY", writeId: null })
    }
  } finally { await setup.close() }
  const leases = new WeakMap<PortableSnapshotLease, { lock: Awaited<ReturnType<typeof acquireFileLock>>; stateDigest: string; end: number; runs: number }>()
  const owner: PortableSnapshotOwner = {
    async acquire(expected, timeoutMs) {
      const pin = portableSnapshotPinSchema.parse(contractSnapshot(expected)), end = Date.now() + duration(timeoutMs)
      const lock = await acquireFileLock(directory, end)
      try {
        const state = await read()
        if (state.state !== "READY" || contractDigest(state.pin) !== contractDigest(pin)) throw new Error("snapshot revision or owner write state changed")
        if (!sameInode(sourceIdentity, await lstat(sourceRoot))) throw new Error("snapshot source root changed")
        const lease = freezeContract({ pin, leaseId: randomUUID(), expiresAt: new Date(end).toISOString(), profile: "COOPERATIVE_FILE_LOCK" as const })
        leases.set(lease, { lock, stateDigest: contractDigest(state), end, runs: 0 }); return lease
      } catch (error) { await lock.close(); throw error }
    },
    async assertValid(lease) {
      const saved = leases.get(lease)
      if (!saved || Date.now() >= saved.end) throw new Error("snapshot lease unknown, released or expired")
      await saved.lock.assertHeld()
      if (!sameInode(sourceIdentity, await lstat(sourceRoot)) || contractDigest(await read()) !== saved.stateDigest) throw new Error("snapshot owner state changed")
    },
    async release(lease) {
      const saved = leases.get(lease)
      if (saved?.runs) throw new Error("snapshot lease is still in use")
      if (saved) { leases.delete(lease); await saved.lock.close() }
    },
    async run(lease, work) {
      await owner.assertValid(lease)
      const saved = leases.get(lease)
      if (!saved) throw new Error("snapshot lease unknown")
      saved.runs++
      try { return await withProcessLocks([saved.lock], work) } finally { saved.runs-- }
    },
  }
  const change = async (expected: PortableSnapshotPin, nextRevision: string, action: () => Promise<void>, reconcile: boolean) => {
    const pin = portableSnapshotPinSchema.parse(contractSnapshot(expected)); text.parse(nextRevision)
    if (typeof action !== "function" || nextRevision === pin.revision || pin.generation >= Number.MAX_SAFE_INTEGER - 1) throw new Error("owner change requires an available generation, new revision and host action")
    const lock = await acquireFileLock(directory, Date.now() + 300_000)
    try {
      const state = await read()
      if (contractDigest(state.pin) !== contractDigest(pin) || (state.state === "WRITE_IN_PROGRESS") !== reconcile) throw new Error("owner write/recovery precondition differs")
      await durableJson(statePath, { ...state, state: "WRITE_IN_PROGRESS", writeId: randomUUID() })
      // Before READY commits, failure/death retains WRITE_IN_PROGRESS. A lost
      // response after the commit may already be READY: inspect, never repeat.
      await withProcessLocks([lock], action); await lock.assertHeld()
      const next = portableSnapshotPinSchema.parse({ ...pin, revision: nextRevision, generation: pin.generation + 1 })
      await durableJson(statePath, { ...state, pin: next, state: "READY", writeId: null })
      return freezeContract(next)
    } finally { await lock.close() }
  }
  return Object.freeze({ ...owner, inspect: async () => freezeContract(await read()),
    mutate: (pin: PortableSnapshotPin, revision: string, action: () => Promise<void>) => change(pin, revision, action, false),
    reconcile: (pin: PortableSnapshotPin, revision: string, verifyOrRepair: () => Promise<void>) => change(pin, revision, verifyOrRepair, true) })
}

/** @internal Fixed local filesystem operations; no writer authority is inferred from a record. */
export const snapshotOwnerInternals = Object.freeze({ privateDirectory, acquireFileLock, durableJson, syncDirectory, syncTree, decode })
