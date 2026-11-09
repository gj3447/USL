/** Logical recursive-workspace state. Physical caches/configuration are not portable authority. */
import { createHash } from "node:crypto"
import { posix } from "node:path"
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { gitTransferInternals } from "./portable-transfer-git.js"
import { encodeGitWorkspaceIndex, gitWorkspaceIndexEntrySchema } from "./git-workspace-index.js"

export const META = 4 * 1024 * 1024
export const label = z.string().min(1).max(512).regex(/^[^\u0000-\u001f\u007f]+$/u)
export const localPath = z.string().min(1).max(4096).regex(/^[^\u0000\r\n]+$/u)
export const pathSchema = z.string().min(1).max(1024).refine(gitTransferInternals.safeRestorePath)
export const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u), digest = contractHash
export const refSchema = z.string().max(512).regex(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u)
  .refine(s => !s.includes("..") && s.split("/").every(p => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock")))
export const refsSchema = z.record(refSchema, oid).refine(v => Object.keys(v).length > 0 && Object.keys(v).length <= 256)
export const treeEntrySchema = z.strictObject({ path: pathSchema, mode: z.enum(["100644", "100755", "120000", "160000"]), objectId: oid })
const indexEntry = gitWorkspaceIndexEntrySchema.extend({ path: pathSchema, mode: treeEntrySchema.shape.mode, blobDigest: digest.nullable() })
const undoStage = z.strictObject({ stage: z.union([z.literal(1), z.literal(2), z.literal(3)]), mode: treeEntrySchema.shape.mode, objectId: oid, blobDigest: digest.nullable() })
export const workingEntrySchema = z.discriminatedUnion("kind", [
  z.strictObject({ path: pathSchema, kind: z.literal("REGULAR"), mode: z.enum(["100644", "100755"]), blobDigest: digest }),
  z.strictObject({ path: pathSchema, kind: z.literal("SYMLINK"), blobDigest: digest }),
  z.strictObject({ path: pathSchema, kind: z.literal("DIRECTORY") }),
  z.strictObject({ path: pathSchema, kind: z.literal("ABSENT") }),
  z.strictObject({ path: pathSchema, kind: z.literal("GITLINK"), childWorktreeId: label.nullable(), presence: z.enum(["ABSENT", "EMPTY_DIRECTORY", "SELECTED_WORKTREE"]) }),
])
export const workspaceStateSchema = z.strictObject({ schema: z.literal("usl-git-workspace-state/v1"), ownerNamespace: contractIri.max(512), repositoryId: label, worktreeId: label,
  head: oid, branch: refSchema.nullable(), objectFormat: z.enum(["sha1", "sha256"]), headTree: z.array(treeEntrySchema).max(100_000),
  sourceIndex: z.strictObject({ byteDigest: digest, version: z.union([z.literal(2), z.literal(3), z.literal(4)]), split: z.boolean(), sparse: z.boolean(),
    sharedDigest: digest.nullable(), discardedCaches: z.array(z.enum(["TREE", "UNTR", "FSMN", "EOIE", "IEOT"])).max(5) }),
  index: z.array(indexEntry).max(100_000), resolveUndo: z.array(z.strictObject({ path: pathSchema, stages: z.array(undoStage).min(1).max(3) })).max(100_000),
  working: z.array(workingEntrySchema).max(100_000), selectedUntracked: z.array(pathSchema).max(100_000),
  sparse: z.strictObject({ enabled: z.boolean(), cone: z.boolean(), patterns: digest.nullable() }),
})
export type GitWorkspaceState = Readonly<z.infer<typeof workspaceStateSchema>>
export type WorkingEntry = z.infer<typeof workingEntrySchema>
export const workspaceLimits = {
  maxRepositories: z.number().int().min(1).max(32).default(16), maxWorktrees: z.number().int().min(1).max(64).default(16),
  maxDepth: z.number().int().min(0).max(16).default(8), maxEntries: z.number().int().min(1).max(100_000).default(20_000),
  maxObjects: z.number().int().min(1).max(100_000).default(20_000), maxLinks: z.number().int().min(0).max(100_000).default(10_000),
  maxLfsObjects: z.number().int().min(0).max(10_000).default(1024),
  maxStoredBytes: z.number().int().min(1).max(256 * 1024 * 1024).default(128 * 1024 * 1024),
  maxStoreEntries: z.number().int().min(1).max(200_000).default(40_000),
  maxUncompressedBytes: z.number().int().min(1).max(128 * 1024 * 1024).default(64 * 1024 * 1024),
  maxPayloadBytes: z.number().int().min(1).max(128 * 1024 * 1024).default(64 * 1024 * 1024),
  maxRestoredBytes: z.number().int().min(1).max(256 * 1024 * 1024).default(128 * 1024 * 1024),
  maxReadBytes: z.number().int().min(1).max(1024 * 1024 * 1024).default(512 * 1024 * 1024),
  maxDurationMs: z.number().int().min(1).max(300_000).default(60_000),
}
export type WorkspaceLimits = z.infer<z.ZodObject<typeof workspaceLimits>>
export class WorkspaceBudget {
  readonly start = performance.now(); readonly wallEnd: number; readBytes = 0
  constructor(readonly limits: WorkspaceLimits) { this.wallEnd = Date.now() + limits.maxDurationMs }
  remaining() { const n = Math.min(this.wallEnd - Date.now(), this.limits.maxDurationMs - (performance.now() - this.start)); if (n < 1) throw new Error("workspace duration budget exceeded"); return Math.max(1, Math.floor(n)) }
  end() { return Date.now() + this.remaining() }
  charge(n: number) { this.remaining(); this.readBytes += n; if (!Number.isSafeInteger(this.readBytes) || this.readBytes > this.limits.maxReadBytes) throw new Error("workspace read byte budget exceeded") }
}
export interface WorkspaceBlobStore { add(bytes: Buffer): Promise<string>; get(digest: string): Promise<Buffer> }
export const blobObjectId = (bytes: Buffer, format: "sha1" | "sha256") => createHash(format).update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
export const privatePath = (name: string) => name.split("/").some(p => /^(?:\.env(?:\..*)?|\.gitconfig|\.git-credentials|\.npmrc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?)$/iu.test(p))
export function checkWorkspacePaths(entries: readonly { path: string; directory?: boolean; absent?: boolean }[]) {
  const folded = new Map<string, string>(), byPath = new Map(entries.map(e => [e.path, e]))
  for (const entry of entries) {
    if (!gitTransferInternals.safeRestorePath(entry.path) || privatePath(entry.path)) throw new Error("unsafe or private workspace path")
    const parts = entry.path.split("/")
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join("/"), key = prefix.normalize("NFC").toLowerCase()
      if (folded.has(key) && folded.get(key) !== prefix) throw new Error("workspace case/normalization path collision")
      folded.set(key, prefix)
      const parent = byPath.get(prefix)
      if (i < parts.length && parent && !parent.directory && !parent.absent && !entry.absent) throw new Error("workspace file/directory collision")
    }
  }
}
export function parseWorkspaceTree(text: string) {
  return text.split("\0").filter(Boolean).map(row => {
    const m = /^(100644|100755|120000|160000) (blob|commit) ([a-f0-9]+)\t(.+)$/su.exec(row)
    if (!m || (m[1] === "160000") !== (m[2] === "commit")) throw new Error("unsupported Git tree entry")
    return treeEntrySchema.parse({ path: m[4], mode: m[1], objectId: m[3] })
  })
}
/** Non-pointer data is null; recognizable but unsupported pointer variants fail closed. */
export function workspaceLfsPointer(bytes: Buffer) {
  if (!/^version https:\/\/(?:git-lfs|hawser)\.github\.com\/spec\//u.test(bytes.subarray(0, 80).toString("ascii"))) return null
  const m = /^version https:\/\/git-lfs.github.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize (0|[1-9][0-9]*)\n$/u.exec(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  if (!m || !Number.isSafeInteger(Number(m[2]))) throw new Error("unsupported workspace LFS pointer")
  return { object: `sha256:${m[1]}`, bytes: Number(m[2]) }
}

/** Validate state against actual payload bytes, including index/undo OIDs and confined symlinks. */
export async function validateWorkspaceState(input: unknown, blobs: WorkspaceBlobStore, budget: WorkspaceBudget): Promise<GitWorkspaceState> {
  const state = workspaceStateSchema.parse(contractSnapshot(input, META)), limit = budget.limits.maxEntries, width = state.objectFormat === "sha1" ? 40 : 64
  if (state.head.length !== width || state.headTree.some(e => e.objectId.length !== width) || [state.headTree, state.index, state.working, state.resolveUndo, state.selectedUntracked].some(a => a.length > limit)) throw new Error("workspace entry count or hash format mismatch")
  const unique = (values: string[]) => { if (new Set(values).size !== values.length) throw new Error("duplicate workspace state entry") }
  unique(state.headTree.map(e => e.path)); unique(state.working.map(e => e.path)); unique(state.resolveUndo.map(e => e.path)); unique(state.selectedUntracked)
  checkWorkspacePaths(state.headTree); checkWorkspacePaths(state.index)
  checkWorkspacePaths(state.working.map(e => ({ path: e.path, directory: e.kind === "DIRECTORY" || e.kind === "GITLINK", absent: e.kind === "ABSENT" })))
  for (const parent of state.working) if (parent.kind === "GITLINK" || parent.kind === "SYMLINK") {
    if (state.working.some(child => child.path.startsWith(parent.path + "/"))) throw new Error("working ownership crosses a submodule or symlink boundary")
  }
  const indexPaths = new Set(state.index.map(e => e.path)), workingPaths = new Set(state.working.map(e => e.path))
  if (state.selectedUntracked.some(p => indexPaths.has(p)) || [...indexPaths, ...state.selectedUntracked].some(p => !workingPaths.has(p)) ||
      state.working.some(e => !indexPaths.has(e.path) && !state.selectedUntracked.includes(e.path) && e.kind !== "GITLINK")) throw new Error("workspace working selection mismatch")
  const encoded = encodeGitWorkspaceIndex(state.index.map(({ blobDigest: _, ...entry }) => entry), state.objectFormat,
    state.resolveUndo.map(row => ({ path: row.path, stages: row.stages.map(({ blobDigest: _, ...stage }) => stage) })))
  budget.charge(encoded.length)
  for (const entry of [...state.index, ...state.resolveUndo.flatMap(row => row.stages)]) {
    budget.remaining()
    if (entry.objectId.length !== width || (entry.mode === "160000") !== (entry.blobDigest === null)) throw new Error("workspace index payload kind mismatch")
    if (entry.blobDigest !== null && blobObjectId(await blobs.get(entry.blobDigest), state.objectFormat) !== entry.objectId) throw new Error("workspace index blob OID mismatch")
  }
  const targets = new Map<string, string>()
  for (const entry of state.working) {
    budget.remaining()
    if (state.selectedUntracked.includes(entry.path) && ["ABSENT", "DIRECTORY", "GITLINK"].includes(entry.kind)) throw new Error("selected untracked path must be a file or symlink")
    if (entry.kind === "REGULAR" || entry.kind === "SYMLINK") {
      const raw = await blobs.get(entry.blobDigest)
      if (entry.kind === "SYMLINK") {
        const target = new TextDecoder("utf-8", { fatal: true }).decode(raw)
        if (!target || Buffer.byteLength(target) > 4096 || target.startsWith("/") || /[\\:\u0000-\u001f\u007f]/u.test(target)) throw new Error("unsupported or escaping workspace symlink")
        targets.set(entry.path, target)
      }
    }
  }
  for (const [path, target] of targets) {
    let queue = target.split("/"), stack = posix.dirname(path) === "." ? [] : posix.dirname(path).split("/"), links = 0
    while (queue.length) {
      budget.remaining(); const part = queue.shift()!
      if (!part || part === ".") continue
      if (part === "..") { if (!stack.length) throw new Error("workspace symlink escapes root"); stack.pop(); continue }
      if (part.toLowerCase() === ".git") throw new Error("workspace symlink points into administration")
      stack.push(part); const next = targets.get(stack.join("/"))
      if (next !== undefined) { if (++links > 40) throw new Error("workspace symlink resolution budget exceeded"); stack.pop(); queue = [...next.split("/"), ...queue] }
    }
  }
  if (state.sparse.enabled && state.sparse.patterns === null) throw new Error("active sparse checkout lacks patterns")
  if (state.sparse.patterns !== null) {
    const patterns = new TextDecoder("utf-8", { fatal: true }).decode(await blobs.get(state.sparse.patterns))
    if (patterns.includes("\0")) throw new Error("unsupported sparse pattern bytes")
  }
  budget.remaining(); return freezeContract(state)
}
