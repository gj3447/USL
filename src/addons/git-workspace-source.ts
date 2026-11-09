/** Observe selected worktrees without running Git against their configuration or filters. */
import { lstat, opendir, readlink, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { z } from "zod"
import { contractDigest, freezeContract } from "../contract-core.js"
import { gitTransferInternals } from "./portable-transfer-git.js"
import { decodeGitWorkspaceIndex, type GitWorkspaceIndexEntry } from "./git-workspace-index.js"
import { META, label, localPath, oid, pathSchema, refSchema, refsSchema, blobObjectId, checkWorkspacePaths, parseWorkspaceTree,
  validateWorkspaceState, type GitWorkspaceState, type WorkingEntry, type WorkspaceBlobStore, type WorkspaceBudget } from "./git-workspace-state.js"

const { git, runGit, safeDirectory, regularBytes, absent, within, sha } = gitTransferInternals
export const workspaceRepositorySchema = z.strictObject({ repositoryId: label, expectedHead: oid, expectedRefs: refsSchema,
  objectFormat: z.enum(["sha1", "sha256"]), objectStores: z.array(localPath).min(1).max(16) })
export const workspaceSourceSchema = z.strictObject({ worktreeId: label, repositoryId: label, sourceRoot: localPath,
  path: pathSchema, expectedHead: oid, expectedBranch: refSchema.nullable(), selectedUntracked: z.array(pathSchema).max(100_000) })
export const workspaceMountSchema = z.strictObject({ parentWorktreeId: label, path: pathSchema, repositoryId: label, childWorktreeId: label.nullable() })
export type WorkspaceSource = z.infer<typeof workspaceSourceSchema>
export type WorkspaceRepository = z.infer<typeof workspaceRepositorySchema>
export type WorkspaceMount = z.infer<typeof workspaceMountSchema>
const decode = (b: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(b)
const inode = async (path: string) => { const s = await lstat(path); return [s.dev, s.ino, s.mode].join(":") }
async function empty(path: string, budget: WorkspaceBudget) { for await (const _ of await opendir(path)) { budget.remaining(); return false } return true }
async function optional(path: string, max: number, budget: WorkspaceBudget): Promise<Buffer | null> {
  try { await safeDirectory(dirname(path), budget.end()); const raw = await regularBytes(path, max, budget.end()); budget.charge(raw.length); return raw }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error }
}

/** Config snapshots are queried on stdin inside the private reader; includes and credentials are never followed. */
async function metadata(source: WorkspaceSource, repository: WorkspaceRepository, reader: string, budget: WorkspaceBudget) {
  const root = await safeDirectory(source.sourceRoot, budget.end()), dotgit = join(root, ".git"), info = await lstat(dotgit)
  let admin: string
  if (info.isDirectory() && !info.isSymbolicLink()) admin = await safeDirectory(dotgit, budget.end())
  else {
    const value = await regularBytes(dotgit, 4096, budget.end()); budget.charge(value.length)
    const match = /^gitdir: ([^\r\n\0]+)\n?$/u.exec(decode(value))
    if (!match) throw new Error("unsupported source gitfile")
    admin = await safeDirectory(resolve(root, match[1]!), budget.end())
  }
  const commonFile = await optional(join(admin, "commondir"), 4096, budget), commonText = commonFile === null ? null : decode(commonFile).trimEnd()
  if (commonText !== null && (!commonText || /[\r\n\0]/u.test(commonText))) throw new Error("invalid source common Git directory")
  const common = commonText === null ? admin : await safeDirectory(resolve(admin, commonText), budget.end())
  if (!repository.objectStores.map(p => resolve(p)).includes(join(common, "objects"))) throw new Error("source object store is not explicitly registered")
  for (const name of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "BISECT_START", "sequencer", "AUTO_MERGE", "index.lock"]) await absent(join(admin, name), "in-progress operation or index lock")
  await absent(join(common, "info/grafts"), "grafted source history")
  const replacement = join(common, "refs/replace")
  try { await safeDirectory(replacement, budget.end()); if (!await empty(replacement, budget)) throw new Error("replace refs require another profile") }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
  const config = await optional(join(common, "config"), 256 * 1024, budget) ?? Buffer.alloc(0)
  const configQuery = async (raw: Buffer, key: string, bool = false) => decode(await runGit(reader,
    ["config", "--no-includes", "--file", "-", ...(bool ? ["--bool"] : []), "--get", key], budget.end(), 4096, raw, true)).trim()
  const checkConfig = async (raw: Buffer) => {
    const names = decode(await runGit(reader, ["config", "--no-includes", "--file", "-", "--null", "--name-only", "--list"], budget.end(), META, raw)).split("\0").filter(Boolean)
    if (names.some(n => /^include(?:if\..*)?\.path$/iu.test(n))) throw new Error("source configuration includes are not supported")
    if (names.some(n => /^extensions\./iu.test(n) && !["extensions.objectformat", "extensions.worktreeconfig", "extensions.partialclone", "extensions.preciousobjects"].includes(n.toLowerCase()))) throw new Error("unsupported repository storage extension")
  }
  await checkConfig(config)
  if ((await configQuery(config, "extensions.objectFormat") || "sha1") !== repository.objectFormat) throw new Error("source object format differs from owner pin")
  const worktreeConfig = await configQuery(config, "extensions.worktreeConfig", true) === "true"
    ? await optional(join(admin, "config.worktree"), 256 * 1024, budget) ?? Buffer.alloc(0) : Buffer.alloc(0)
  await checkConfig(worktreeConfig)
  const boolean = async (name: string) => (await configQuery(worktreeConfig, name, true) || await configQuery(config, name, true) || "false") === "true"
  const sparseEnabled = await boolean("core.sparseCheckout"), sparseCone = await boolean("core.sparseCheckoutCone")
  const patterns = await optional(join(admin, "info/sparse-checkout"), 256 * 1024, budget)
  if (sparseEnabled && patterns === null) throw new Error("source sparse patterns unavailable")
  const packed = await optional(join(common, "packed-refs"), META, budget), packedRefs = new Map<string, string>()
  if (packed !== null) for (const row of decode(packed).split("\n")) {
    if (!row || row.startsWith("#") || /^\^[a-f0-9]+$/u.test(row)) continue
    const m = /^([a-f0-9]{40}|[a-f0-9]{64}) ([^\s\0]+)$/u.exec(row)
    if (!m || packedRefs.has(m[2]!) || m[2]!.startsWith("refs/replace/")) throw new Error("unsupported packed refs")
    packedRefs.set(m[2]!, m[1]!)
  }
  const readRef = async (name: string) => {
    const raw = await optional(join(common, name), 1024, budget), value = raw === null ? packedRefs.get(name) : decode(raw).trimEnd()
    if (!value || !oid.safeParse(value).success) throw new Error("source pinned ref missing or indirect")
    return value
  }
  for (const [name, value] of Object.entries(repository.expectedRefs)) if (await readRef(name) !== value) throw new Error("source refs differ from owner pins")
  const headRaw = await regularBytes(join(admin, "HEAD"), 1024, budget.end()); budget.charge(headRaw.length)
  const headText = decode(headRaw).trimEnd(), branch = headText.startsWith("ref: ") ? refSchema.parse(headText.slice(5)) : null
  const head = branch === null ? oid.parse(headText) : await readRef(branch)
  if (head !== source.expectedHead || branch !== source.expectedBranch || (branch !== null && repository.expectedRefs[branch] !== head)) throw new Error("source HEAD/attachment differs from owner pins")
  const indexRaw = await regularBytes(join(admin, "index"), META, budget.end()); budget.charge(indexRaw.length)
  const index = decodeGitWorkspaceIndex(indexRaw, repository.objectFormat, budget.limits.maxEntries)
  const shared = index.splitHash === null ? null : await optional(join(admin, "sharedindex." + index.splitHash), META, budget)
  if (index.splitHash !== null && (shared === null || shared.subarray(-(repository.objectFormat === "sha1" ? 20 : 32)).toString("hex") !== index.splitHash)) throw new Error("source split-index prerequisite missing or changed")
  if (shared !== null) decodeGitWorkspaceIndex(shared, repository.objectFormat, budget.limits.maxEntries)
  const fingerprint = contractDigest({ root: await inode(root), admin: await inode(admin), common: await inode(common), config: sha(config), worktreeConfig: sha(worktreeConfig),
    head: sha(headRaw), index: sha(indexRaw), shared: shared === null ? null : sha(shared), patterns: patterns === null ? null : sha(patterns), selectedRefs: repository.expectedRefs })
  return { root, admin, common, head, branch, index, indexRaw, shared, sparseEnabled, sparseCone, patterns, fingerprint }
}

export async function captureGitWorkspaceState(source: WorkspaceSource, repository: WorkspaceRepository, reader: string, ownerNamespace: string,
  mounts: readonly WorkspaceMount[], blobs: WorkspaceBlobStore, budget: WorkspaceBudget) {
  const before = await metadata(source, repository, reader, budget)
  await writeFile(join(reader, "index"), before.indexRaw, { mode: 0o600 })
  let parsed = before.index
  if (parsed.split) {
    if (before.shared !== null) await writeFile(join(reader, "sharedindex." + parsed.splitHash), before.shared, { mode: 0o600 })
    await git(reader, ["update-index", "--no-split-index", "--index-version=3"], budget.end())
    const normalized = await regularBytes(join(reader, "index"), META, budget.end()); budget.charge(normalized.length)
    parsed = decodeGitWorkspaceIndex(normalized, repository.objectFormat, budget.limits.maxEntries)
    if (parsed.split) throw new Error("split index normalization failed")
  }
  const logical: GitWorkspaceIndexEntry[] = []
  for (const entry of parsed.entries) {
    if (entry.mode !== "040000") logical.push(entry)
    else {
      const text = await git(reader, ["ls-tree", "-r", "-z", "--full-tree", entry.objectId], budget.end(), META)
      for (const child of parseWorkspaceTree(text)) logical.push({ ...child, path: entry.path + child.path, stage: 0, assumeValid: false, skipWorktree: true, intentToAdd: false })
    }
    if (logical.length > budget.limits.maxEntries) throw new Error("expanded sparse index entry budget exceeded")
  }
  logical.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)) || a.stage - b.stage)
  const headTree = parseWorkspaceTree(await git(reader, ["ls-tree", "-r", "-z", "--full-tree", before.head], budget.end(), META))
  checkWorkspacePaths(headTree); checkWorkspacePaths(logical)
  if (headTree.length > budget.limits.maxEntries) throw new Error("HEAD tree entry budget exceeded")
  const cache = new Map<string, string>()
  const payload = async (entry: { objectId: string; mode: string }): Promise<string | null> => {
    if (entry.mode === "160000") return null
    const existing = cache.get(entry.objectId); if (existing) return existing
    const raw = await runGit(reader, ["cat-file", "blob", entry.objectId], budget.end(), budget.limits.maxPayloadBytes)
    budget.charge(raw.length)
    if (blobObjectId(raw, repository.objectFormat) !== entry.objectId) throw new Error("index blob prerequisite differs from OID")
    const value = await blobs.add(raw); cache.set(entry.objectId, value); return value
  }
  const index = []
  for (const entry of logical) index.push({ ...entry, blobDigest: await payload(entry) })
  const resolveUndo = []
  for (const row of parsed.resolveUndo) {
    const stages = []; for (const entry of row.stages) stages.push({ ...entry, blobDigest: await payload(entry) })
    resolveUndo.push({ path: row.path, stages })
  }
  const localMounts = mounts.filter(m => m.parentWorktreeId === source.worktreeId), indexPaths = new Set(index.map(e => e.path))
  if (new Set(source.selectedUntracked).size !== source.selectedUntracked.length || source.selectedUntracked.some(p => indexPaths.has(p))) throw new Error("untracked selection overlaps index or duplicates")
  const paths = [...new Set([...indexPaths, ...source.selectedUntracked, ...localMounts.map(m => m.path)])].sort()
  if (paths.length > budget.limits.maxEntries) throw new Error("selected working path budget exceeded")
  const working: WorkingEntry[] = []
  for (const name of paths) {
    checkWorkspacePaths([{ path: name }]); budget.remaining()
    const mount = localMounts.find(m => m.path === name), path = join(before.root, name)
    let missing = false, parent = before.root
    for (const part of name.split("/").slice(0, -1)) {
      parent = join(parent, part)
      try { const info = await lstat(parent); if (info.isSymbolicLink()) throw new Error("source parent symlink is not followed"); if (!info.isDirectory()) { missing = true; break } }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { missing = true; break } throw error }
    }
    let info: Awaited<ReturnType<typeof lstat>> | null = null
    if (!missing) try { info = await lstat(path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
    if (info === null) {
      if (mount?.childWorktreeId !== null && mount?.childWorktreeId !== undefined) throw new Error("selected submodule worktree is absent")
      working.push(mount ? { path: name, kind: "GITLINK", childWorktreeId: null, presence: "ABSENT" } : { path: name, kind: "ABSENT" }); continue
    }
    if (mount?.childWorktreeId !== null && mount?.childWorktreeId !== undefined) {
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("selected submodule worktree is not a real directory")
      working.push({ path: name, kind: "GITLINK", childWorktreeId: mount.childWorktreeId, presence: "SELECTED_WORKTREE" }); continue
    }
    if (info.isDirectory()) {
      if (mount) { if (!await empty(path, budget)) throw new Error("nonempty submodule needs an explicit selected worktree"); working.push({ path: name, kind: "GITLINK", childWorktreeId: null, presence: "EMPTY_DIRECTORY" }) }
      else working.push({ path: name, kind: "DIRECTORY" })
      continue
    }
    if (!info.isFile() && !info.isSymbolicLink()) throw new Error("special working file is unsupported")
    const raw = info.isSymbolicLink() ? await readlink(path, { encoding: "buffer" }) : await regularBytes(path, budget.limits.maxPayloadBytes, budget.end())
    budget.charge(raw.length); const after = await lstat(path)
    if (["dev", "ino", "mode", "size", "mtimeMs", "ctimeMs"].some(k => info![k as keyof typeof info] !== after[k as keyof typeof after])) throw new Error("working file changed during capture")
    const blobDigest = await blobs.add(raw)
    working.push(info.isSymbolicLink() ? { path: name, kind: "SYMLINK", blobDigest } : { path: name, kind: "REGULAR", mode: info.mode & 0o100 ? "100755" : "100644", blobDigest })
  }
  const state = await validateWorkspaceState({ schema: "usl-git-workspace-state/v1", ownerNamespace, repositoryId: source.repositoryId, worktreeId: source.worktreeId,
    head: before.head, branch: before.branch, objectFormat: repository.objectFormat, headTree, index, resolveUndo, working,
    selectedUntracked: [...source.selectedUntracked].sort(), sourceIndex: { byteDigest: before.index.rawDigest, version: before.index.version, split: before.index.split, sparse: before.index.sparse,
      sharedDigest: before.shared === null ? null : sha(before.shared), discardedCaches: [...new Set([...before.index.discardedCaches, ...parsed.discardedCaches])].sort() },
    sparse: { enabled: before.sparseEnabled, cone: before.sparseCone, patterns: before.patterns === null ? null : await blobs.add(before.patterns) },
  }, blobs, budget)
  const after = await metadata(source, repository, reader, budget)
  if (after.fingerprint !== before.fingerprint) throw new Error("source metadata changed during capture")
  await rm(join(reader, "index"), { force: true })
  if (before.index.splitHash !== null) await rm(join(reader, "sharedindex." + before.index.splitHash), { force: true })
  return freezeContract({ state, fingerprint: contractDigest({ metadata: before.fingerprint, state }), common: before.common, admin: before.admin })
}
