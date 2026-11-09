/** CP04: selected recursive dirty/sparse workspaces, complete histories and actual LFS bytes. */
import { randomUUID } from "node:crypto"
import { lstat, mkdir, opendir, readlink, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { z } from "zod"
import { contractDigest, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { gitTransferInternals } from "./portable-transfer-git.js"
import { exportGitObjectClosure, importGitObjectClosure, parseGitObjectClosureManifest, gitObjectClosureInternals, type GitObjectClosureManifest } from "./portable-transfer-git-dependencies.js"
import { GitDependencyRequiredError } from "./portable-transfer-git-dependency-package.js"
import { decodeGitWorkspaceIndex, encodeGitWorkspaceIndex } from "./git-workspace-index.js"
import { captureGitWorkspaceState, workspaceMountSchema, workspaceRepositorySchema, workspaceSourceSchema, type WorkspaceMount, type WorkspaceSource } from "./git-workspace-source.js"
import { META, WorkspaceBudget, blobObjectId, checkWorkspacePaths, digest, label, localPath, oid, parseWorkspaceTree, pathSchema,
  validateWorkspaceState, workspaceLfsPointer, workspaceLimits, workspaceStateSchema, type GitWorkspaceState, type WorkspaceBlobStore } from "./git-workspace-state.js"

const { git, runGit, safeDirectory, regularBytes, absent, sha, within } = gitTransferInternals
const historyLink = z.strictObject({ parentRepositoryId: label, tree: oid, name: z.string().min(1).max(2048), commit: oid, repositoryId: label })
const payloadRow = z.strictObject({ digest, bytes: z.number().int().nonnegative().max(128 * 1024 * 1024) })
const repoRow = z.strictObject({ repositoryId: label, manifestDigest: digest })
const stateRow = z.strictObject({ worktreeId: label, repositoryId: label, path: pathSchema, stateDigest: digest })
const scope = { profile: "SELECTED_RECURSIVE_RAW_WORKSPACES_V1", consistency: "NON_ATOMIC_RECHECKED", indexEncoding: "REBUILT_V3_EXPANDED",
  configuration: "NEW_LOCAL_SAFE_CONFIG_ONLY", filters: "NOT_EXECUTED_OR_REGISTERED", unselectedUntracked: "NOT_CAPTURED", ignored: "ONLY_EXPLICITLY_SELECTED_DATA",
  stash: "NOT_CAPTURED", reflog: "NOT_CAPTURED", inProgress: "HOLD", permissions: "EXECUTABLE_BIT_ONLY", authority: "NOT_GRANTED", execution: "NOT_REQUESTED" } as const
const scopeSchema = z.strictObject(Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, z.literal(v)])) as { [K in keyof typeof scope]: z.ZodLiteral<(typeof scope)[K]> })
const manifestSchema = z.strictObject({ schema: z.literal("usl-git-workspace-package/v1"), ownerNamespace: contractIri.max(512), rootRepositoryId: label,
  repositories: z.array(repoRow).min(1).max(32), worktrees: z.array(stateRow).min(1).max(64), historicalLinks: z.array(historyLink).max(100_000),
  mounts: z.array(workspaceMountSchema).max(100_000), payloads: z.array(payloadRow).max(200_000), scope: scopeSchema })
export type GitWorkspacePackageManifest = Readonly<z.infer<typeof manifestSchema>>
const exportSchema = z.strictObject({ schema: z.literal("usl-git-workspace-export/v1"), ownerNamespace: contractIri.max(512), rootRepositoryId: label,
  repositories: z.array(workspaceRepositorySchema).min(1).max(32), worktrees: z.array(workspaceSourceSchema).min(1).max(64), historicalLinks: z.array(historyLink).max(100_000),
  mounts: z.array(workspaceMountSchema).max(100_000), lfsSources: z.array(z.strictObject({ object: digest, path: localPath })).max(10_000), destinationParent: localPath, ...workspaceLimits })
const verifySchema = z.strictObject({ schema: z.literal("usl-git-workspace-verify/v1"), artifactPath: localPath, expectedPackageDigest: digest,
  allowedOwnerNamespace: contractIri.max(512), expectedRootRepositoryId: label, ...workspaceLimits })
const importSchema = verifySchema.extend({ schema: z.literal("usl-git-workspace-import/v1"), destinationParent: localPath,
  destinationName: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u).refine(gitTransferInternals.safeRestorePath) })
const name = (id: string) => sha(Buffer.from(id)).slice(7)
const repoPath = (id: string) => `repositories/${name(id)}`
const statePath = (id: string) => `states/${name(id)}.json`
const payloadPath = (id: string) => `payloads/${id.slice(7)}`
const json = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n")
const decode = (bytes: Buffer): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
function unique<T>(rows: readonly T[], key: (row: T) => string, kind: string) {
  const map = new Map<string, T>(); for (const row of rows) { const id = key(row); if (map.has(id)) throw new Error(`duplicate workspace ${kind}`); map.set(id, row) } return map
}
const mountKey = (m: Pick<WorkspaceMount, "parentWorktreeId" | "path">) => JSON.stringify([m.parentWorktreeId, m.path])
const historyKey = (l: { parentRepositoryId: string; tree: string; name: string; commit: string }) => JSON.stringify([l.parentRepositoryId, l.tree, l.name, l.commit])
async function exact(root: string, expected: string[], budget: WorkspaceBudget) {
  const names: string[] = []; await safeDirectory(root, budget.end())
  for await (const entry of await opendir(root)) { budget.remaining(); if (names.length >= expected.length) throw new Error("unexpected workspace artifact entry"); names.push(entry.name) }
  if (JSON.stringify(names.sort()) !== JSON.stringify([...expected].sort())) throw new Error("workspace artifact entries differ")
}
async function isEmpty(path: string, budget: WorkspaceBudget) { for await (const _ of await opendir(path)) { budget.remaining(); return false } return true }
async function read(path: string, max: number, budget: WorkspaceBudget) { const raw = await regularBytes(path, max, budget.end()); budget.charge(raw.length); return raw }

function blobStore(root: string, rows: readonly z.infer<typeof payloadRow>[], budget: WorkspaceBudget, writable: boolean) {
  const catalog = unique(rows, r => r.digest, "payload"), used = new Set<string>()
  let bytes = rows.reduce((n, r) => n + r.bytes, 0)
  if (bytes > budget.limits.maxPayloadBytes) throw new Error("workspace payload byte budget exceeded")
  const store: WorkspaceBlobStore = {
    add: async input => {
      if (!writable) throw new Error("workspace payload store is read-only")
      const raw = Buffer.from(input), digest = sha(raw)
      if (!catalog.has(digest)) {
        if (bytes + raw.length > budget.limits.maxPayloadBytes || catalog.size >= 200_000) throw new Error("workspace payload budget exceeded")
        await writeFile(join(root, payloadPath(digest)), raw, { flag: "wx", mode: 0o600 }); bytes += raw.length; catalog.set(digest, { digest, bytes: raw.length })
      }
      return digest
    },
    get: async id => {
      const row = catalog.get(id); if (!row) throw new GitDependencyRequiredError("required workspace payload is absent")
      const raw = await read(join(root, payloadPath(id)), row.bytes, budget)
      if (raw.length !== row.bytes || sha(raw) !== id) throw new Error("workspace payload hash/length mismatch")
      used.add(id); return raw
    },
  }
  return { ...store, catalog, used, rows: () => [...catalog.values()].sort((a, b) => a.digest.localeCompare(b.digest)) }
}
type TopologyRow = Pick<z.infer<typeof stateRow>, "worktreeId" | "repositoryId" | "path">
function topology(root: string, repositories: readonly { repositoryId: string }[], worktrees: readonly TopologyRow[],
  historical: readonly z.infer<typeof historyLink>[], mounts: readonly WorkspaceMount[], budget: WorkspaceBudget) {
  const repos = unique(repositories, r => r.repositoryId, "repository"), trees = unique(worktrees, w => w.worktreeId, "worktree")
  unique(repositories, r => name(r.repositoryId), "repository storage path"); unique(worktrees, w => name(w.worktreeId), "worktree state path")
  unique(worktrees, w => w.path.normalize("NFC").toLowerCase(), "worktree path"); unique(mounts, mountKey, "mount"); unique(historical, historyKey, "historical link")
  if (!repos.has(root) || repos.size > budget.limits.maxRepositories || trees.size > budget.limits.maxWorktrees || mounts.length + historical.length > budget.limits.maxLinks) throw new Error("workspace topology count or root mismatch")
  if (!worktrees.some(w => w.repositoryId === root)) throw new Error("root repository needs a selected worktree")
  const parents = new Map<string, WorkspaceMount>(), edges = new Map<string, Set<string>>()
  const edge = (from: string, to: string) => { if (!repos.has(from) || !repos.has(to)) throw new GitDependencyRequiredError("bound repository is not selected"); const set = edges.get(from) ?? new Set(); set.add(to); edges.set(from, set) }
  for (const w of worktrees) if (!repos.has(w.repositoryId)) throw new Error("worktree repository is absent")
  for (const link of historical) edge(link.parentRepositoryId, link.repositoryId)
  for (const mount of mounts) {
    const parent = trees.get(mount.parentWorktreeId); if (!parent) throw new Error("submodule parent worktree is absent")
    edge(parent.repositoryId, mount.repositoryId)
    if (mount.childWorktreeId !== null) {
      const child = trees.get(mount.childWorktreeId)
      if (!child || parents.has(child.worktreeId) || child.repositoryId !== mount.repositoryId || child.path !== parent.path + "/" + mount.path) throw new Error("submodule worktree topology differs from owner binding")
      parents.set(child.worktreeId, mount)
    }
  }
  const visiting = new Set<string>(), depths = new Map<string, number>()
  const visit = (id: string, depth: number) => {
    if (depth > budget.limits.maxDepth || visiting.has(id)) throw new Error("workspace repository cycle/depth budget exceeded")
    if ((depths.get(id) ?? -1) >= depth) return
    depths.set(id, depth); visiting.add(id); for (const child of edges.get(id) ?? []) visit(child, depth + 1); visiting.delete(id)
  }
  visit(root, 0); if (depths.size !== repos.size) throw new Error("unselected repository is outside workspace dependency graph")
  for (const a of worktrees) for (const b of worktrees) if (a !== b && b.path.startsWith(a.path + "/")) {
    let current = b.worktreeId, matched = false
    for (let n = 0; n <= worktrees.length && parents.has(current); n++) { current = parents.get(current)!.parentWorktreeId; if (current === a.worktreeId) { matched = true; break } }
    if (!matched) throw new Error("overlapping worktree paths lack explicit nested mounts")
  }
  checkWorkspacePaths(worktrees.map(w => ({ path: w.path, directory: true })))
  return { repos, trees }
}

async function dependencies(manifest: GitWorkspacePackageManifest, repositories: ReadonlyMap<string, GitObjectClosureManifest>,
  states: ReadonlyMap<string, GitWorkspaceState>, blobs: ReturnType<typeof blobStore>, budget: WorkspaceBudget, requirePayloads: boolean) {
  topology(manifest.rootRepositoryId, manifest.repositories, manifest.worktrees, manifest.historicalLinks, manifest.mounts, budget)
  const links = unique(manifest.historicalLinks, historyKey, "historical link"), usedLinks = new Set<string>(), usedMounts = new Set<string>()
  const needed = new Map<string, Map<string, number>>(), all = new Map<string, number>()
  const need = (repositoryId: string, object: string, bytes: number) => {
    if ((all.has(object) && all.get(object) !== bytes) || bytes > budget.limits.maxPayloadBytes) throw new Error("LFS pointer size mismatch or budget exceeded")
    all.set(object, bytes); const local = needed.get(repositoryId) ?? new Map<string, number>(); local.set(object, bytes); needed.set(repositoryId, local)
  }
  let objectCount = 0, uncompressed = 0, bundles = 0, entries = 0, restoredBytes = 0
  for (const [id, repo] of repositories) {
    objectCount += repo.objectCount; uncompressed += repo.uncompressedBytes; bundles += repo.bundleBytes
    for (const link of repo.dependencies.gitlinks) { const key = historyKey({ parentRepositoryId: id, ...link }); if (!links.has(key)) throw new GitDependencyRequiredError("historical submodule lacks owner binding"); usedLinks.add(key) }
    for (const pointer of repo.dependencies.lfsPointers) need(id, pointer.object, pointer.bytes)
  }
  if (usedLinks.size !== links.size) throw new Error("historical binding is not present in Git tree bytes")
  const staged = new Set<string>()
  for (const [id, state] of states) {
    const row = manifest.worktrees.find(w => w.worktreeId === id)!, repo = repositories.get(row.repositoryId)
    if (!repo || state.ownerNamespace !== manifest.ownerNamespace || state.repositoryId !== row.repositoryId || state.worktreeId !== id || state.objectFormat !== repo.objectFormat ||
        (state.branch !== null && repo.expectedRefs[state.branch] !== state.head)) throw new Error("workspace state owner/repository/branch mismatch")
    entries += state.headTree.length + state.index.length + state.working.length + state.resolveUndo.reduce((n, r) => n + r.stages.length, 0)
    const gitlinks = [...state.index, ...state.resolveUndo.flatMap(r => r.stages.map(s => ({ ...s, path: r.path })))].filter(e => e.mode === "160000")
    for (const link of gitlinks) {
      const key = mountKey({ parentWorktreeId: id, path: link.path })
      if (!manifest.mounts.some(m => mountKey(m) === key)) throw new GitDependencyRequiredError("current/undo submodule lacks explicit workspace binding")
      usedMounts.add(key)
    }
    for (const mount of manifest.mounts.filter(m => m.parentWorktreeId === id)) {
      if (state.headTree.some(e => e.path === mount.path && e.mode === "160000")) usedMounts.add(mountKey(mount))
      const working = state.working.find(e => e.path === mount.path)
      if (!working || (mount.childWorktreeId !== null && (working.kind !== "GITLINK" || working.childWorktreeId !== mount.childWorktreeId || working.presence !== "SELECTED_WORKTREE")) ||
          (working.kind === "GITLINK" && ((working.childWorktreeId !== null) !== (working.presence === "SELECTED_WORKTREE") || working.childWorktreeId !== mount.childWorktreeId))) throw new Error("working submodule differs from mount declaration")
    }
    if (state.working.some(e => e.kind === "GITLINK" && !manifest.mounts.some(m => m.parentWorktreeId === id && m.path === e.path))) throw new Error("unregistered working submodule")
    for (const item of [...state.index, ...state.resolveUndo.flatMap(r => r.stages)]) if (item.blobDigest !== null) {
      const bytes = await blobs.get(item.blobDigest), key = JSON.stringify([state.repositoryId, item.objectId])
      if (!staged.has(key)) { staged.add(key); objectCount++; uncompressed += bytes.length }
      const pointer = workspaceLfsPointer(bytes); if (pointer) need(state.repositoryId, pointer.object, pointer.bytes)
    }
    for (const item of state.working) if (item.kind === "REGULAR" || item.kind === "SYMLINK") {
      const bytes = await blobs.get(item.blobDigest); restoredBytes += bytes.length
      if (item.kind === "REGULAR") { const pointer = workspaceLfsPointer(bytes); if (pointer) need(state.repositoryId, pointer.object, pointer.bytes) }
    }
  }
  if (usedMounts.size !== manifest.mounts.length) throw new Error("unused workspace submodule binding")
  for (const local of needed.values()) for (const bytes of local.values()) restoredBytes += bytes
  if (objectCount > budget.limits.maxObjects || uncompressed > budget.limits.maxUncompressedBytes || entries > budget.limits.maxEntries ||
      bundles + manifest.payloads.reduce((n, r) => n + r.bytes, 0) > budget.limits.maxPayloadBytes || all.size > budget.limits.maxLfsObjects || restoredBytes > budget.limits.maxRestoredBytes) throw new Error("aggregate workspace object/entry/byte budget exceeded")
  if (requirePayloads) for (const [object, bytes] of all) {
    if (!blobs.catalog.has(object)) throw new GitDependencyRequiredError("LFS pointer payload is missing")
    if (blobs.catalog.get(object)!.bytes !== bytes || (await blobs.get(object)).length !== bytes) throw new Error("LFS payload differs from pointer")
  }
  return { needed, all, objectCount, uncompressedBytes: uncompressed, bundleBytes: bundles, restoredBytes, entries }
}

async function verify(input: z.infer<typeof verifySchema>, budget: WorkspaceBudget) {
  const root = await safeDirectory(input.artifactPath, budget.end()); await exact(root, ["manifest.json", "repositories", "states", "payloads"], budget)
  const bytes = await read(join(root, "manifest.json"), META, budget)
  if (sha(bytes) !== input.expectedPackageDigest) throw new Error("independent workspace package pin mismatch")
  const manifest = manifestSchema.parse(decode(bytes)); let metadataBytes = bytes.length
  if (manifest.ownerNamespace !== input.allowedOwnerNamespace || manifest.rootRepositoryId !== input.expectedRootRepositoryId) throw new Error("workspace owner/root mismatch")
  topology(manifest.rootRepositoryId, manifest.repositories, manifest.worktrees, manifest.historicalLinks, manifest.mounts, budget)
  await exact(join(root, "repositories"), manifest.repositories.map(r => name(r.repositoryId)), budget)
  await exact(join(root, "states"), manifest.worktrees.map(w => name(w.worktreeId) + ".json"), budget)
  await exact(join(root, "payloads"), manifest.payloads.map(p => p.digest.slice(7)), budget)
  const blobs = blobStore(root, manifest.payloads, budget, false), repositories = new Map<string, GitObjectClosureManifest>(), states = new Map<string, GitWorkspaceState>()
  for (const row of manifest.repositories) {
    const folder = join(root, repoPath(row.repositoryId)); await exact(folder, ["manifest.json", "repo.bundle"], budget)
    const raw = await read(join(folder, "manifest.json"), META - metadataBytes, budget); metadataBytes += raw.length
    if (sha(raw) !== row.manifestDigest) throw new Error("workspace repository manifest pin mismatch")
    const repo = parseGitObjectClosureManifest(decode(raw))
    if (repo.ownerNamespace !== manifest.ownerNamespace || repo.repositoryId !== row.repositoryId) throw new Error("workspace repository identity mismatch")
    const bundle = await read(join(folder, "repo.bundle"), Math.min(repo.bundleBytes, budget.limits.maxPayloadBytes), budget)
    if (bundle.length !== repo.bundleBytes || sha(bundle) !== repo.bundleDigest) throw new Error("workspace bundle hash mismatch")
    repositories.set(row.repositoryId, repo)
  }
  for (const row of manifest.worktrees) {
    const raw = await read(join(root, statePath(row.worktreeId)), META - metadataBytes, budget); metadataBytes += raw.length
    if (sha(raw) !== row.stateDigest) throw new Error("workspace state pin mismatch")
    states.set(row.worktreeId, await validateWorkspaceState(decode(raw), blobs, budget))
  }
  const totals = await dependencies(manifest, repositories, states, blobs, budget, true)
  if (blobs.used.size !== manifest.payloads.length) throw new Error("unselected workspace payload would be disclosed")
  return { root, manifest, repositories, states, blobs, totals }
}

/** Verifies metadata and bytes. Independent Git fsck and materialization occur in import. */
export async function verifyGitWorkspacePackage(input: unknown) {
  const r = verifySchema.parse(contractSnapshot(input, META)), checked = await verify(r, new WorkspaceBudget(r))
  return freezeContract({ artifactPath: checked.root, packageDigest: r.expectedPackageDigest, manifest: checked.manifest,
    totals: { objects: checked.totals.objectCount, uncompressedBytes: checked.totals.uncompressedBytes, entries: checked.totals.entries, restoredBytes: checked.totals.restoredBytes },
    verification: "BYTES_IDENTITY_AND_DEPENDENCIES_ONLY" as const })
}

async function fingerprint(root: string, budget: WorkspaceBudget) {
  const rows: unknown[] = [], stack = [root]; let bytes = 0, entries = 0
  const maxBytes = budget.limits.maxStoredBytes + budget.limits.maxPayloadBytes + budget.limits.maxRestoredBytes + 8 * META
  while (stack.length) {
    const directory = stack.pop()!; await safeDirectory(directory, budget.end())
    for await (const entry of await opendir(directory)) {
      budget.remaining(); if (++entries > budget.limits.maxEntries * 4 + budget.limits.maxObjects * 3 + 4096) throw new Error("restore structure budget exceeded")
      const path = join(directory, entry.name), info = await lstat(path), relativePath = relative(root, path)
      if (info.isDirectory() && !info.isSymbolicLink()) { stack.push(path); rows.push([relativePath, "DIRECTORY", info.mode & 0o777]); continue }
      if (!info.isFile() && !info.isSymbolicLink()) throw new Error("unexpected restore special entry")
      const raw = info.isSymbolicLink() ? await readlink(path, { encoding: "buffer" }) : await read(path, maxBytes - bytes, budget)
      if (info.isSymbolicLink()) budget.charge(raw.length)
      bytes += raw.length; if (bytes > maxBytes) throw new Error("restore fingerprint byte budget exceeded")
      rows.push([relativePath, info.isSymbolicLink() ? "SYMLINK" : "REGULAR", info.mode & 0o777, raw.length, sha(raw)])
    }
  }
  return contractDigest(rows.sort((a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); return x < y ? -1 : x > y ? 1 : 0 }))
}
type RestoreResult = { readonly destinationPath: string; readonly packageDigest: string; readonly manifest: GitWorkspacePackageManifest;
  readonly worktrees: readonly { readonly worktreeId: string; readonly repositoryId: string; readonly path: string; readonly head: string; readonly branch: string | null }[];
  readonly verification: "ISOLATED_GIT_AND_SELECTED_WORKSPACE_BYTES"; readonly authority: "NOT_GRANTED"; readonly execution: "NOT_REQUESTED" }
const restores = new WeakMap<object, { result: RestoreResult; root: { dev: number; ino: number }; fingerprint: string; limits: z.infer<z.ZodObject<typeof workspaceLimits>> }>()

async function restore(r: z.infer<typeof importSchema>, budget: WorkspaceBudget): Promise<RestoreResult> {
  const checked = await verify({ ...r, schema: "usl-git-workspace-verify/v1" }, budget), parent = await safeDirectory(r.destinationParent, budget.end())
  if (within(parent, checked.root) || within(checked.root, parent)) throw new Error("workspace package and destination parent overlap")
  const destination = join(parent, r.destinationName), lock = join(parent, `.usl-workspace-lock-${name(r.destinationName.toLowerCase())}`), stage = join(lock, "stage")
  await mkdir(lock, { mode: 0o700 }); const lockInfo = await lstat(lock)
  let reserved: Awaited<ReturnType<typeof lstat>> | undefined, published = false
  try {
    await mkdir(destination, { mode: 0o700 }); reserved = await lstat(destination)
    await mkdir(stage, { mode: 0o700 }); await mkdir(join(stage, "repositories"), { mode: 0o700 }); await mkdir(join(stage, "worktrees"), { mode: 0o700 }); await mkdir(join(stage, "states"), { mode: 0o700 })
    const repos = new Map<string, string>(); let objects = 0, rawBytes = 0, bundles = 0
    for (const row of checked.manifest.repositories) {
      const repo = checked.repositories.get(row.repositoryId)!, imported = await importGitObjectClosure({ schema: "usl-git-object-closure-import/v1",
        artifactPath: join(checked.root, repoPath(row.repositoryId)), expectedManifestDigest: row.manifestDigest, allowedOwnerNamespace: r.allowedOwnerNamespace, expectedRepositoryId: row.repositoryId,
        destinationParent: join(stage, "repositories"), destinationName: name(row.repositoryId), maxObjects: r.maxObjects - objects,
        maxUncompressedBytes: r.maxUncompressedBytes - rawBytes, maxBundleBytes: r.maxPayloadBytes - bundles, maxDurationMs: budget.remaining() })
      objects += repo.objectCount; rawBytes += repo.uncompressedBytes; bundles += repo.bundleBytes; budget.charge(repo.bundleBytes)
      repos.set(row.repositoryId, imported.repositoryPath)
    }
    for (const link of checked.manifest.historicalLinks) if ((await git(repos.get(link.repositoryId)!, ["cat-file", "-t", link.commit], budget.end())).trim() !== "commit") throw new GitDependencyRequiredError("historical submodule target commit is not included")
    for (const [id, state] of checked.states) {
      const repo = repos.get(state.repositoryId)!
      const actualTree = parseWorkspaceTree(await git(repo, ["ls-tree", "-r", "-z", "--full-tree", state.head], budget.end(), META))
      if (contractDigest(actualTree) !== contractDigest(state.headTree)) throw new Error("workspace HEAD tree differs from actual Git objects")
      for (const item of [...state.index, ...state.resolveUndo.flatMap(row => row.stages.map(e => ({ ...e, path: row.path })))]) {
        if (item.blobDigest !== null) {
          const raw = await checked.blobs.get(item.blobDigest)
          if (blobObjectId(raw, state.objectFormat) !== item.objectId || (await runGit(repo, ["hash-object", "-w", "--stdin"], budget.end(), 128, raw)).toString("ascii").trim() !== item.objectId) throw new Error("restored index blob differs")
        } else {
          const mount = checked.manifest.mounts.find(m => m.parentWorktreeId === id && m.path === item.path)!
          if ((await git(repos.get(mount.repositoryId)!, ["cat-file", "-t", item.objectId], budget.end())).trim() !== "commit") throw new GitDependencyRequiredError("index/undo submodule commit is not in selected history")
        }
      }
    }
    for (const [id, objects] of checked.totals.needed) for (const [object, bytes] of objects) {
      const raw = await checked.blobs.get(object); if (raw.length !== bytes) throw new Error("restored LFS byte length differs")
      const hash = object.slice(7), folder = join(repos.get(id)!, "lfs/objects", hash.slice(0, 2), hash.slice(2, 4))
      await mkdir(folder, { recursive: true, mode: 0o700 }); await writeFile(join(folder, hash), raw, { flag: "wx", mode: 0o600 })
    }
    for (const repo of repos.values()) { await git(repo, ["fsck", "--full", "--strict", "--no-reflogs", "--no-progress", "--no-dangling"], budget.end()); await git(repo, ["config", "extensions.worktreeConfig", "true"], budget.end()) }
    const updates: { path: string; bytes: Buffer }[] = []
    const ordered = [...checked.manifest.worktrees].sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path))
    for (const row of ordered) {
      const state = checked.states.get(row.worktreeId)!, repo = repos.get(row.repositoryId)!, target = join(stage, "worktrees", row.path)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 }); await safeDirectory(dirname(target), budget.end())
      await git(repo, ["worktree", "add", "--no-checkout", "--detach", target, state.head], budget.end())
      const admin = (await git(target, ["rev-parse", "--absolute-git-dir"], budget.end())).trim()
      if (admin === join(repo, "worktrees") || !within(join(repo, "worktrees"), admin)) throw new Error("restored administration escaped repository")
      await safeDirectory(admin, budget.end())
      await git(target, ["config", "--worktree", "core.bare", "false"], budget.end())
      await git(target, ["config", "--worktree", "core.sparseCheckout", String(state.sparse.enabled)], budget.end())
      await git(target, ["config", "--worktree", "core.sparseCheckoutCone", String(state.sparse.cone)], budget.end())
      await git(target, ["config", "--worktree", "index.sparse", "false"], budget.end())
      if (state.branch !== null) await git(target, ["symbolic-ref", "HEAD", state.branch], budget.end())
      const encoded = encodeGitWorkspaceIndex(state.index.map(({ blobDigest: _, ...e }) => e), state.objectFormat,
        state.resolveUndo.map(row => ({ path: row.path, stages: row.stages.map(({ blobDigest: _, ...e }) => e) })))
      await writeFile(join(admin, "index"), encoded, { flag: "wx", mode: 0o600 })
      if (state.sparse.patterns !== null) { await mkdir(join(admin, "info"), { recursive: true, mode: 0o700 }); await writeFile(join(admin, "info/sparse-checkout"), await checked.blobs.get(state.sparse.patterns), { flag: "wx", mode: 0o600 }) }
      for (const item of state.working.filter(e => e.kind !== "SYMLINK")) {
        if (item.kind === "ABSENT" || (item.kind === "GITLINK" && item.presence !== "EMPTY_DIRECTORY")) continue
        const path = join(target, item.path); await mkdir(dirname(path), { recursive: true, mode: 0o700 }); await safeDirectory(dirname(path), budget.end())
        if (item.kind === "DIRECTORY" || item.kind === "GITLINK") await mkdir(path, { recursive: true, mode: 0o700 })
        else { const raw = await checked.blobs.get(item.blobDigest); await writeFile(path, raw, { flag: "wx", mode: item.mode === "100755" ? 0o700 : 0o600 }); if (!(await read(path, raw.length, budget)).equals(raw)) throw new Error("working bytes changed during restore") }
      }
      for (const item of state.working) if (item.kind === "SYMLINK") {
        const path = join(target, item.path); await mkdir(dirname(path), { recursive: true, mode: 0o700 }); await safeDirectory(dirname(path), budget.end())
        await symlink(new TextDecoder("utf-8", { fatal: true }).decode(await checked.blobs.get(item.blobDigest)), path)
      }
      const actualIndex = decodeGitWorkspaceIndex(await read(join(admin, "index"), META, budget), state.objectFormat, r.maxEntries)
      if (!encoded.equals(encodeGitWorkspaceIndex(actualIndex.entries, state.objectFormat, actualIndex.resolveUndo))) throw new Error("restored logical index differs")
      updates.push({ path: join(target, ".git"), bytes: Buffer.from(`gitdir: ${join(destination, relative(stage, admin))}\n`) },
        { path: join(admin, "gitdir"), bytes: Buffer.from(join(destination, "worktrees", row.path, ".git") + "\n") })
      await writeFile(join(stage, statePath(row.worktreeId)), json(state), { flag: "wx", mode: 0o600 })
    }
    // Compare every declared working entry after all nested worktrees exist.
    for (const row of ordered) {
      const state = checked.states.get(row.worktreeId)!, target = join(stage, "worktrees", row.path)
      for (const entry of state.working) {
        const path = join(target, entry.path)
        let info: Awaited<ReturnType<typeof lstat>> | null = null
        try { info = await lstat(path) } catch (error) { if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error }
        if (entry.kind === "ABSENT" || (entry.kind === "GITLINK" && entry.presence === "ABSENT")) { if (info !== null) throw new Error("declared absent working entry was materialized"); continue }
        if (info === null) throw new Error("declared working entry was not materialized")
        if (entry.kind === "REGULAR") {
          if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o100 ? "100755" : "100644") !== entry.mode || sha(await read(path, r.maxPayloadBytes, budget)) !== entry.blobDigest) throw new Error("restored working file differs from declaration")
        } else if (entry.kind === "SYMLINK") {
          if (!info.isSymbolicLink()) throw new Error("restored working symlink differs from declaration")
          const raw = await readlink(path, { encoding: "buffer" }); budget.charge(raw.length)
          if (sha(raw) !== entry.blobDigest) throw new Error("restored working symlink differs from declaration")
        } else if (!info.isDirectory() || info.isSymbolicLink() || (entry.kind === "GITLINK" && entry.presence === "EMPTY_DIRECTORY" && !await isEmpty(path, budget))) throw new Error("restored working directory differs from declaration")
      }
    }
    for (const update of updates) { await read(update.path, 4096, budget); await writeFile(update.path, update.bytes, { mode: 0o600 }) }
    await writeFile(join(stage, "workspace.json"), json({ schema: "usl-git-workspace-restored/v1", packageDigest: r.expectedPackageDigest, manifest: checked.manifest }), { flag: "wx", mode: 0o600 })
    if (sha(await read(join(checked.root, "manifest.json"), META, budget)) !== r.expectedPackageDigest) throw new Error("workspace package changed during restore")
    const pinned = await fingerprint(stage, budget), current = await lstat(destination)
    if (current.dev !== reserved.dev || current.ino !== reserved.ino || !await isEmpty(destination, budget)) throw new Error("workspace destination reservation changed")
    await rename(stage, destination); published = true
    for (const row of ordered) {
      const state = checked.states.get(row.worktreeId)!, target = join(destination, "worktrees", row.path)
      if ((await git(target, ["rev-parse", "--path-format=absolute", "--git-common-dir"], budget.end())).trim() !== join(destination, repoPath(row.repositoryId)) ||
          (await git(target, ["rev-parse", "HEAD"], budget.end())).trim() !== state.head ||
          (await git(target, ["symbolic-ref", "-q", "HEAD"], budget.end(), META, true)).trim() !== (state.branch ?? "")) throw new Error("published workspace topology differs")
    }
    if (await fingerprint(destination, budget) !== pinned) throw new Error("published workspace changed before verification")
    const rootInfo = await lstat(destination), result: RestoreResult = freezeContract({ destinationPath: destination, packageDigest: r.expectedPackageDigest, manifest: checked.manifest,
      worktrees: ordered.map(w => ({ worktreeId: w.worktreeId, repositoryId: w.repositoryId, path: "worktrees/" + w.path, head: checked.states.get(w.worktreeId)!.head, branch: checked.states.get(w.worktreeId)!.branch })),
      verification: "ISOLATED_GIT_AND_SELECTED_WORKSPACE_BYTES", authority: "NOT_GRANTED", execution: "NOT_REQUESTED" })
    restores.set(result, { result, root: { dev: rootInfo.dev, ino: rootInfo.ino }, fingerprint: pinned, limits: r }); return result
  } catch (error) {
    await rm(stage, { recursive: true, force: true })
    if (reserved && !published) { const current = await lstat(destination).catch(() => undefined); if (current?.isDirectory() && !current.isSymbolicLink() && current.dev === reserved.dev && current.ino === reserved.ino && await isEmpty(destination, budget)) await rmdir(destination) }
    // A published but unverified tree is preserved for owner recovery, never erased as an existing destination.
    throw error
  } finally {
    const current = await lstat(lock).catch(() => undefined)
    if (current?.isDirectory() && current.dev === lockInfo.dev && current.ino === lockInfo.ino && await isEmpty(lock, budget)) await rmdir(lock)
  }
}

export async function importGitWorkspacePackage(input: unknown): Promise<RestoreResult> {
  const r = importSchema.parse(contractSnapshot(input, META)); return restore(r, new WorkspaceBudget(r))
}
export async function recheckGitWorkspaceRestore(input: unknown): Promise<RestoreResult> {
  const saved = input !== null && typeof input === "object" ? restores.get(input) : undefined
  if (!saved) throw new Error("unknown or copied workspace restore handle")
  const budget = new WorkspaceBudget(saved.limits), current = await lstat(saved.result.destinationPath)
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== saved.root.dev || current.ino !== saved.root.ino || await fingerprint(saved.result.destinationPath, budget) !== saved.fingerprint) throw new Error("restored workspace changed after verification")
  const after = await lstat(saved.result.destinationPath)
  if (!after.isDirectory() || after.isSymbolicLink() || after.dev !== saved.root.dev || after.ino !== saved.root.ino) throw new Error("restore root changed during recheck")
  return saved.result
}

/** Capture exact owner-selected topology; all publication follows independent restoration and source rechecks. */
export async function exportGitWorkspacePackage(input: unknown) {
  const r = exportSchema.parse(contractSnapshot(input, META)), budget = new WorkspaceBudget(r)
  topology(r.rootRepositoryId, r.repositories, r.worktrees, r.historicalLinks, r.mounts, budget)
  const parent = await safeDirectory(r.destinationParent, budget.end()), sources = new Map<string, WorkspaceSource>()
  for (const source of r.worktrees) {
    const root = await safeDirectory(source.sourceRoot, budget.end())
    if (within(root, parent) || within(parent, root) || [...sources.values()].some(s => s.sourceRoot === root)) throw new Error("source worktree overlaps destination or duplicates a root")
    sources.set(source.worktreeId, { ...source, sourceRoot: root })
  }
  for (const mount of r.mounts) if (mount.childWorktreeId !== null) {
    if (sources.get(mount.childWorktreeId)!.sourceRoot !== join(sources.get(mount.parentWorktreeId)!.sourceRoot, mount.path)) throw new Error("physical submodule root differs from explicit mount")
  }
  for (const a of sources.values()) for (const b of sources.values()) if (a !== b && within(a.sourceRoot, b.sourceRoot) && !b.path.startsWith(a.path + "/")) throw new Error("physical nesting differs from workspace topology")
  const id = randomUUID(), stage = join(parent, `.usl-workspace-export-${id}`), artifactPath = join(parent, `usl-workspace-${id}`), scratch = join(parent, `.usl-workspace-reader-${id}`), proof = join(parent, `.usl-workspace-proof-${id}`)
  await mkdir(stage, { mode: 0o700 }); await mkdir(scratch, { mode: 0o700 }); await mkdir(proof, { mode: 0o700 })
  try {
    for (const folder of ["repositories", "states", "payloads"]) await mkdir(join(stage, folder), { mode: 0o700 })
    const blobs = blobStore(stage, [], budget, true), repositories = new Map<string, GitObjectClosureManifest>(), rows: z.infer<typeof repoRow>[] = [], readers = new Map<string, string>()
    let stored = 0, storeEntries = 0, objects = 0, rawBytes = 0, bundleBytes = 0, metadataBytes = 0
    for (const repository of r.repositories) {
      const stores: string[] = []
      for (const path of repository.objectStores) {
        const store = await safeDirectory(path, budget.end()); if (within(store, parent) || within(parent, store) || stores.includes(store)) throw new Error("object store overlap or duplicate")
        stores.push(store)
      }
      const reader = join(scratch, name(repository.repositoryId)); await gitObjectClosureInternals.init(reader, repository.objectFormat, budget.end())
      const observed = await gitObjectClosureInternals.copyStores(stores, reader, { objectFormat: repository.objectFormat, maxStoredBytes: r.maxStoredBytes - stored, maxStoreEntries: r.maxStoreEntries - storeEntries }, budget.end())
      stored += observed.copiedBytes; storeEntries += observed.inspectedEntries; budget.charge(observed.copiedBytes)
      await gitObjectClosureInternals.setRefs(reader, repository, budget.end()); readers.set(repository.repositoryId, reader)
      const captured = await exportGitObjectClosure({ schema: "usl-git-object-closure-export/v1", ownerNamespace: r.ownerNamespace, ...repository, objectStores: [join(reader, "objects")],
        destinationParent: join(stage, "repositories"), maxObjects: r.maxObjects - objects, maxUncompressedBytes: r.maxUncompressedBytes - rawBytes,
        maxBundleBytes: r.maxPayloadBytes - bundleBytes, maxStoredBytes: r.maxStoredBytes - stored, maxStoreEntries: r.maxStoreEntries - storeEntries, maxDurationMs: budget.remaining() })
      stored += captured.sourceObservation.copiedBytes; storeEntries += captured.sourceObservation.inspectedEntries; budget.charge(captured.sourceObservation.copiedBytes)
      objects += captured.manifest.objectCount; rawBytes += captured.manifest.uncompressedBytes; bundleBytes += captured.manifest.bundleBytes
      await rename(captured.artifactPath, join(stage, repoPath(repository.repositoryId)))
      metadataBytes += json(captured.manifest).length; repositories.set(repository.repositoryId, captured.manifest); rows.push({ repositoryId: repository.repositoryId, manifestDigest: captured.manifestDigest })
    }
    const states = new Map<string, GitWorkspaceState>(), observations = new Map<string, string>(), worktrees: z.infer<typeof stateRow>[] = []
    const commonOwners = new Map<string, string>(), ownerCommon = new Map<string, string>()
    for (const source of sources.values()) {
      const captured = await captureGitWorkspaceState(source, r.repositories.find(repo => repo.repositoryId === source.repositoryId)!, readers.get(source.repositoryId)!, r.ownerNamespace, r.mounts, blobs, budget)
      if (within(captured.common, parent) || within(captured.admin, parent)) throw new Error("destination overlaps source Git administration")
      if ((commonOwners.has(captured.common) && commonOwners.get(captured.common) !== source.repositoryId) ||
          (ownerCommon.has(source.repositoryId) && ownerCommon.get(source.repositoryId) !== captured.common)) throw new Error("source repository/common-directory identity mismatch")
      commonOwners.set(captured.common, source.repositoryId); ownerCommon.set(source.repositoryId, captured.common)
      const bytes = json(captured.state); metadataBytes += bytes.length; if (metadataBytes > META) throw new Error("aggregate workspace metadata budget exceeded")
      await writeFile(join(stage, statePath(source.worktreeId)), bytes, { flag: "wx", mode: 0o600 }); states.set(source.worktreeId, captured.state); observations.set(source.worktreeId, captured.fingerprint)
      worktrees.push({ worktreeId: source.worktreeId, repositoryId: source.repositoryId, path: source.path, stateDigest: sha(bytes) })
    }
    const base = { schema: "usl-git-workspace-package/v1" as const, ownerNamespace: r.ownerNamespace, rootRepositoryId: r.rootRepositoryId,
      repositories: rows.sort((a, b) => a.repositoryId.localeCompare(b.repositoryId)), worktrees: worktrees.sort((a, b) => a.worktreeId.localeCompare(b.worktreeId)),
      historicalLinks: r.historicalLinks, mounts: r.mounts, payloads: blobs.rows(), scope }
    const required = await dependencies(base, repositories, states, blobs, budget, false), lfsSources = unique(r.lfsSources, s => s.object, "LFS source")
    if ([...lfsSources.keys()].some(object => !required.all.has(object))) throw new Error("unselected LFS source")
    for (const [object, bytes] of required.all) {
      const source = lfsSources.get(object)
      if (source) {
        await safeDirectory(dirname(source.path), budget.end()); if (within(parent, resolve(source.path))) throw new Error("LFS source overlaps package parent")
        const raw = await read(source.path, Math.min(bytes, r.maxPayloadBytes), budget)
        if (raw.length !== bytes || sha(raw) !== object) throw new Error("LFS source differs from pointer")
        await blobs.add(raw)
      } else if (!blobs.catalog.has(object)) throw new GitDependencyRequiredError("LFS bytes need an explicit source or a selected hydrated working file")
    }
    const manifest = manifestSchema.parse({ ...base, payloads: blobs.rows() }), bytes = json(manifest)
    if (metadataBytes + bytes.length > META) throw new Error("aggregate workspace metadata budget exceeded")
    await writeFile(join(stage, "manifest.json"), bytes, { flag: "wx", mode: 0o600 })
    const pins = { expectedPackageDigest: sha(bytes), allowedOwnerNamespace: r.ownerNamespace, expectedRootRepositoryId: r.rootRepositoryId }
    const limits = Object.fromEntries(Object.keys(workspaceLimits).map(key => [key, r[key as keyof typeof workspaceLimits]]))
    await restore(importSchema.parse({ schema: "usl-git-workspace-import/v1", artifactPath: stage, ...pins, destinationParent: proof, destinationName: "verified", ...limits }), budget)
    const readOnlyBlobs: WorkspaceBlobStore = { get: blobs.get, add: async raw => { const value = sha(raw); if (!blobs.catalog.has(value) || !(await blobs.get(value)).equals(raw)) throw new Error("source payload changed during package capture"); return value } }
    for (const source of sources.values()) {
      const current = await captureGitWorkspaceState(source, r.repositories.find(repo => repo.repositoryId === source.repositoryId)!, readers.get(source.repositoryId)!, r.ownerNamespace, r.mounts, readOnlyBlobs, budget)
      if (current.fingerprint !== observations.get(source.worktreeId)) throw new Error("source workspace changed during coordinated capture")
    }
    await rm(proof, { recursive: true }); await rm(scratch, { recursive: true }); await safeDirectory(stage, budget.end()); await safeDirectory(parent, budget.end()); await absent(artifactPath, "existing workspace package")
    await rename(stage, artifactPath)
    return freezeContract({ artifactPath, packageDigest: sha(bytes), manifest, sourceObservation: "NON_ATOMIC_RECHECKED" as const })
  } catch (error) { await rm(stage, { recursive: true, force: true }); await rm(scratch, { recursive: true, force: true }); await rm(proof, { recursive: true, force: true }); throw error }
}
