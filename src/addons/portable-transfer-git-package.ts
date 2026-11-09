/** CP03: one pinned history + raw-state package, with no changes to the source worktree. */
import { randomUUID } from "node:crypto"
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"
import { contractDigest, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { exportCleanGitTransfer, gitTransferInternals, parseCleanGitTransferManifest } from "./portable-transfer-git.js"
import { exportGitWorktreeState, recheckGitWorktreeSource, verifyGitWorktreeState } from "./portable-transfer-git-state.js"
import { gitStateRevisionId, importGitWorktreeState } from "./portable-transfer-git-state-restore.js"

export { exportGitWorktreeState, verifyGitWorktreeState } from "./portable-transfer-git-state.js"
export { importGitWorktreeState, recheckGitStateRestore, gitStateRevisionId } from "./portable-transfer-git-state-restore.js"
export { rebindGitStateRestore } from "./portable-transfer-git-state-bindings.js"

const { git, runGit, safeDirectory, regularBytes, absent, within, sha, deadline, inspectClosure, safeRestorePath } = gitTransferInternals
const META = 4 * 1024 * 1024, MAX_BYTES = 512 * 1024 * 1024
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/u), oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
const label = z.string().min(1).max(512).regex(/^[^\u0000-\u001f\u007f]+$/u)
const path = z.string().min(1).max(4096)
const ref = z.string().max(512).regex(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u)
  .refine(s => !s.includes("..") && s.split("/").every(p => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock")))
const refs = z.record(ref, oid).refine(v => Object.keys(v).length > 0 && Object.keys(v).length <= 256)
const identity = { ownerNamespace: contractIri.max(512), repositoryId: label, worktreeId: label }
const budget = { maxBundleBytes: z.number().int().min(1).max(MAX_BYTES).default(64 * 1024 * 1024),
  maxUncompressedBytes: z.number().int().min(1).max(MAX_BYTES).default(64 * 1024 * 1024),
  maxCheckoutBytes: z.number().int().min(1).max(MAX_BYTES).default(64 * 1024 * 1024),
  maxStateBytes: z.number().int().min(1).max(64 * 1024 * 1024).default(16 * 1024 * 1024),
  maxStateEntries: z.number().int().min(1).max(10_000).default(10_000),
  maxObjects: z.number().int().min(1).max(100_000).default(100_000),
  maxDurationMs: z.number().int().min(1).max(300_000).default(60_000) }
const requestSchema = z.strictObject({ schema: z.literal("usl-git-state-package-export/v1"), sourceRoot: path, destinationParent: path,
  ...identity, issuer: contractIri.max(512), observedAt: z.iso.datetime({ offset: false }), expectedHead: oid,
  expectedRefs: refs, expectedObjectFormat: z.enum(["sha1", "sha256"]),
  selectedUntracked: z.array(z.string().min(1).max(1024).refine(safeRestorePath)).max(10_000), ...budget })
const packageSchema = z.strictObject({ schema: z.literal("usl-git-state-package/v1"), ...identity,
  head: oid, refs, objectFormat: z.enum(["sha1", "sha256"]), branch: ref.nullable(),
  history: z.strictObject({ path: z.literal("history"), receiptDigest: digest }),
  state: z.strictObject({ path: z.literal("state"), receiptDigest: digest }),
  consistency: z.literal("NON_ATOMIC_RECHECKED"), scope: z.literal("PINNED_HISTORY_AND_SELECTED_RAW_REGULAR_STATE"), authority: z.literal("NOT_GRANTED") })
export type GitStatePackage = Readonly<z.infer<typeof packageSchema>>
const sourceChecks = new WeakMap<object, (maxDurationMs: number) => Promise<void>>()
export const parseGitStatePackageExport = (input: unknown) => freezeContract(requestSchema.parse(contractSnapshot(input, META)))
/** Extend the original source observation through a surrounding publication transaction. */
export async function recheckGitStatePackageSource(value: object, maxDurationMs: number) {
  const check = sourceChecks.get(value)
  if (!check) throw new Error("unknown Git state package source handle")
  if (!Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1 || maxDurationMs > 300_000) throw new Error("invalid source recheck duration")
  await check(maxDurationMs)
}
const verifySchema = z.strictObject({ schema: z.literal("usl-git-state-package-verify/v1"), artifactPath: path, expectedPackageDigest: digest,
  allowedOwnerNamespace: contractIri.max(512), expectedRepositoryId: label, expectedWorktreeId: label, ...budget })
const leaf = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u).refine(safeRestorePath)
const importSchema = verifySchema.extend({ schema: z.literal("usl-git-state-package-import/v1"), destinationParent: path, destinationName: leaf,
  worktreePath: leaf, freshnessMode: z.enum(["HISTORICAL_SNAPSHOT", "LOCAL_BRANCH"]).default("HISTORICAL_SNAPSHOT"),
  files: z.array(z.strictObject({ nativeId: label, representationId: label, path: z.string().min(1).max(1024).refine(safeRestorePath),
    expectedByteDigest: digest, expectedByteLength: z.number().int().min(0).max(64 * 1024 * 1024) })).max(1024) })
export const parseGitStatePackageImport = (input: unknown) => freezeContract(importSchema.parse(contractSnapshot(input, META)))
const remaining = (end: number) => { deadline(end); return Math.max(1, end - Date.now()) }
const json = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
const entries = async (root: string, expected: string[]) => {
  if ((await readdir(root)).sort().join("\n") !== [...expected].sort().join("\n")) throw new Error("unexpected Git state package entry")
}
const observedRefs = async (root: string, expected: Record<string, string>, end: number) => {
  const rows = (await git(root, ["for-each-ref", "--format=%(refname)%00%(objectname)", ...Object.keys(expected)], end, META)).split("\n").filter(Boolean)
  const actual: Record<string, string> = Object.create(null)
  for (const row of rows) {
    const [name, value, extra] = row.split("\0")
    if (!name || !value || extra !== undefined || Object.hasOwn(actual, name)) throw new Error("invalid source ref response")
    actual[name] = value
  }
  if (contractDigest(actual) !== contractDigest(expected)) throw new Error("source refs differ from owner pins")
}

/** The internal clean checkout is bounded and discarded; the original index/working tree is read-only. */
export async function exportGitStatePackage(input: unknown) {
  const r = requestSchema.parse(contractSnapshot(input, META)), end = Date.now() + r.maxDurationMs
  const root = await safeDirectory(r.sourceRoot, end), parent = await safeDirectory(r.destinationParent, end)
  if (within(root, parent) || within(parent, root)) throw new Error("source and package destination must be separate")
  const stage = join(parent, `.usl-git-package-stage-${randomUUID()}`), artifactPath = join(parent, `usl-git-package-${randomUUID()}`)
  await mkdir(stage, { mode: 0o700 })
  try {
    const state = await exportGitWorktreeState({ schema: "usl-git-state-export/v1", sourceRoot: root, destinationParent: stage,
      ownerNamespace: r.ownerNamespace, repositoryId: r.repositoryId, worktreeId: r.worktreeId, issuer: r.issuer, observedAt: r.observedAt,
      expectedHead: r.expectedHead, expectedObjectFormat: r.expectedObjectFormat, selectedUntracked: r.selectedUntracked,
      maxBytes: r.maxStateBytes, maxEntries: r.maxStateEntries, maxDurationMs: remaining(end) })
    if (state.state.branch !== null && r.expectedRefs[state.state.branch] !== r.expectedHead) throw new Error("attached HEAD must be included in pinned refs")
    await observedRefs(root, r.expectedRefs, end)
    await inspectClosure(root, r, end, r.maxObjects, r.maxUncompressedBytes)
    // Bound HEAD materialization before any checkout writes. State capture has
    // already rejected symlinks, attributes, submodules and unsafe paths.
    let checkoutBytes = 0
    for (const file of state.state.headTree) {
      const size = Number((await git(root, ["cat-file", "-s", file.objectId], end, 64)).trim())
      if (!Number.isSafeInteger(size) || size < 0 || (checkoutBytes += size) > r.maxCheckoutBytes) throw new Error("temporary checkout byte budget exceeded")
    }
    const rawBundle = join(stage, "capture.bundle")
    await writeFile(rawBundle, await runGit(root, ["bundle", "create", "--version=3", "-", ...Object.keys(r.expectedRefs), "HEAD"], end, r.maxBundleBytes), { flag: "wx", mode: 0o600 })
    const clean = join(stage, "clean")
    await mkdir(clean, { mode: 0o700 })
    await git(clean, ["init", "--template=", `--object-format=${r.expectedObjectFormat}`], end)
    await git(clean, ["bundle", "unbundle", rawBundle], end)
    for (const [name, value] of Object.entries(r.expectedRefs)) await git(clean, ["update-ref", name, value], end)
    // A clean snapshot of HEAD is sufficient; original attachment is preserved
    // by the sidecar and checked again in the final source observation.
    await git(clean, ["update-ref", "--no-deref", "HEAD", r.expectedHead], end)
    await git(clean, ["read-tree", "--reset", "-u", "HEAD"], end)
    const history = await exportCleanGitTransfer({ schema: "usl-clean-git-export/v1", sourceRoot: clean, destinationParent: state.artifactPath,
      ownerNamespace: r.ownerNamespace, repositoryId: r.repositoryId, worktreeId: r.worktreeId, issuer: r.issuer, observedAt: r.observedAt,
      expectedHead: r.expectedHead, expectedRefs: r.expectedRefs, expectedObjectFormat: r.expectedObjectFormat,
      maxBundleBytes: r.maxBundleBytes, maxUncompressedBytes: r.maxUncompressedBytes, maxObjects: r.maxObjects, maxDurationMs: remaining(end) })
    await rename(history.bundlePath, join(stage, "history"))
    await rename(state.artifactPath, join(stage, "state"))
    await rm(clean, { recursive: true }); await rm(rawBundle)
    await recheckGitWorktreeSource(state, remaining(end))
    await observedRefs(root, r.expectedRefs, end)
    const manifest = packageSchema.parse({ schema: "usl-git-state-package/v1", ownerNamespace: r.ownerNamespace,
      repositoryId: r.repositoryId, worktreeId: r.worktreeId, head: r.expectedHead, refs: r.expectedRefs, objectFormat: r.expectedObjectFormat,
      branch: state.state.branch, history: { path: "history", receiptDigest: history.receiptDigest }, state: { path: "state", receiptDigest: state.receiptDigest },
      consistency: "NON_ATOMIC_RECHECKED", scope: "PINNED_HISTORY_AND_SELECTED_RAW_REGULAR_STATE", authority: "NOT_GRANTED" })
    const bytes = Buffer.from(JSON.stringify(manifest) + "\n"), packageDigest = sha(bytes)
    await writeFile(join(stage, "package.json"), bytes, { flag: "wx", mode: 0o600 })
    await verifyGitStatePackage({ schema: "usl-git-state-package-verify/v1", artifactPath: stage, expectedPackageDigest: packageDigest,
      allowedOwnerNamespace: r.ownerNamespace, expectedRepositoryId: r.repositoryId, expectedWorktreeId: r.worktreeId,
      maxBundleBytes: r.maxBundleBytes, maxUncompressedBytes: r.maxUncompressedBytes, maxObjects: r.maxObjects,
      maxStateBytes: r.maxStateBytes, maxStateEntries: r.maxStateEntries, maxDurationMs: remaining(end) })
    await recheckGitWorktreeSource(state, remaining(end)); await observedRefs(root, r.expectedRefs, end)
    await safeDirectory(parent, end); await safeDirectory(stage, end); await absent(artifactPath, "existing package destination")
    deadline(end); await rename(stage, artifactPath)
    const result = freezeContract({ artifactPath, packageDigest, historyPath: join(artifactPath, "history"), statePath: join(artifactPath, "state"), manifest })
    sourceChecks.set(result, async maxDurationMs => {
      const recheckEnd = Date.now() + maxDurationMs
      await recheckGitWorktreeSource(state, maxDurationMs); await observedRefs(root, r.expectedRefs, recheckEnd)
    })
    return result
  } catch (error) { await rm(stage, { recursive: true, force: true }); throw error }
}

/** Validate pairing, bounded bytes and identity. Git fsck/checkout verification still occurs in the importer. */
export async function verifyGitStatePackage(input: unknown) {
  const r = verifySchema.parse(contractSnapshot(input, META)), end = Date.now() + r.maxDurationMs
  const root = await safeDirectory(r.artifactPath, end); await entries(root, ["package.json", "history", "state"])
  const bytes = await regularBytes(join(root, "package.json"), META, end)
  if (sha(bytes) !== r.expectedPackageDigest) throw new Error("independent package digest mismatch")
  const manifest = packageSchema.parse(json(bytes))
  if (manifest.ownerNamespace !== r.allowedOwnerNamespace || manifest.repositoryId !== r.expectedRepositoryId || manifest.worktreeId !== r.expectedWorktreeId) throw new Error("package owner/repository/worktree mismatch")
  const historyPath = await safeDirectory(join(root, "history"), end), statePath = await safeDirectory(join(root, "state"), end)
  await entries(historyPath, ["manifest.json", "receipt.json", "repo.bundle"])
  const receiptBytes = await regularBytes(join(historyPath, "receipt.json"), META, end)
  if (sha(receiptBytes) !== manifest.history.receiptDigest) throw new Error("history receipt digest mismatch")
  const receipt = z.strictObject({ schema: z.literal("usl-clean-git-receipt/v1"), manifestDigest: digest, manifestByteDigest: digest,
    bundleByteDigest: digest, bytes: z.number().int().positive(), objectCount: z.number().int().positive(), execution: z.literal("LOCAL_EXPORT_ONLY") }).parse(json(receiptBytes))
  const historyBytes = await regularBytes(join(historyPath, "manifest.json"), META, end)
  const history = parseCleanGitTransferManifest(json(historyBytes))
  if (history.bundle.objectCount > r.maxObjects || history.bundle.reachableUncompressedBytes > r.maxUncompressedBytes) throw new Error("history object/uncompressed byte budget exceeded")
  const bundle = await regularBytes(join(historyPath, "repo.bundle"), r.maxBundleBytes, end)
  if (sha(historyBytes) !== receipt.manifestByteDigest || contractDigest(history) !== receipt.manifestDigest || sha(bundle) !== receipt.bundleByteDigest || bundle.length !== receipt.bytes ||
      history.bundle.byteDigest !== receipt.bundleByteDigest || history.bundle.bytes !== receipt.bytes || history.bundle.objectCount !== receipt.objectCount ||
      history.ownerNamespace !== manifest.ownerNamespace || history.repositoryId !== manifest.repositoryId || history.worktreeId !== manifest.worktreeId ||
      history.expectedHead !== manifest.head || history.objectFormat !== manifest.objectFormat || contractDigest(history.expectedRefs) !== contractDigest(manifest.refs)) throw new Error("history bytes or identity differ from package")
  const state = await verifyGitWorktreeState({ schema: "usl-git-state-verify/v1", artifactPath: statePath, expectedReceiptDigest: manifest.state.receiptDigest,
    allowedOwnerNamespace: r.allowedOwnerNamespace, expectedRepositoryId: r.expectedRepositoryId, expectedWorktreeId: r.expectedWorktreeId, expectedHead: manifest.head,
    maxBytes: r.maxStateBytes, maxEntries: r.maxStateEntries, maxDurationMs: remaining(end) })
  if (state.branch !== manifest.branch || state.objectFormat !== manifest.objectFormat || (manifest.branch !== null && manifest.refs[manifest.branch] !== manifest.head)) throw new Error("state attachment/object format mismatch")
  return freezeContract({ artifactPath: root, packageDigest: sha(bytes), manifest, historyPath, statePath, state, verification: "BYTES_AND_IDENTITY_ONLY" as const })
}

/** Restore through the existing independent history/index/working-byte verifier, with one shared deadline. */
export async function importGitStatePackage(input: unknown) {
  const r = parseGitStatePackageImport(input), end = Date.now() + r.maxDurationMs
  const limits = { maxBundleBytes: r.maxBundleBytes, maxUncompressedBytes: r.maxUncompressedBytes, maxCheckoutBytes: r.maxCheckoutBytes,
    maxObjects: r.maxObjects, maxStateBytes: r.maxStateBytes, maxStateEntries: r.maxStateEntries }
  const checked = await verifyGitStatePackage({ schema: "usl-git-state-package-verify/v1", artifactPath: r.artifactPath,
    expectedPackageDigest: r.expectedPackageDigest, allowedOwnerNamespace: r.allowedOwnerNamespace,
    expectedRepositoryId: r.expectedRepositoryId, expectedWorktreeId: r.expectedWorktreeId, ...limits, maxDurationMs: remaining(end) })
  return importGitWorktreeState({ schema: "usl-git-state-import/v1", bundlePath: checked.historyPath,
    expectedReceiptDigest: checked.manifest.history.receiptDigest, allowedOwnerNamespace: r.allowedOwnerNamespace, expectedRepositoryId: r.expectedRepositoryId,
    destinationParent: r.destinationParent, destinationName: r.destinationName, freshnessMode: r.freshnessMode,
    worktrees: [{ worktreeId: r.expectedWorktreeId, path: r.worktreePath, head: checked.manifest.head,
      ...(checked.manifest.branch === null ? {} : { branch: checked.manifest.branch }), artifactPath: checked.statePath,
      expectedStateReceiptDigest: checked.manifest.state.receiptDigest }],
    files: r.files.map(file => ({ ...file, worktreeId: r.expectedWorktreeId, revisionId: gitStateRevisionId(checked.manifest.state.receiptDigest) })),
    ...limits, maxDurationMs: remaining(end) })
}
