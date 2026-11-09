/** CP04: closed recursive Git histories plus verified LFS bytes. No remote fetch or workspace execution. */
import { randomUUID } from "node:crypto"
import { lstat, mkdir, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { gitTransferInternals } from "./portable-transfer-git.js"
import { exportGitObjectClosure, importGitObjectClosure, parseGitObjectClosureManifest, type GitObjectClosureManifest } from "./portable-transfer-git-dependencies.js"

const { git, safeDirectory, regularBytes, absent, within, sha, safeRestorePath } = gitTransferInternals
const META = 4 * 1024 * 1024, MAX_BYTES = 128 * 1024 * 1024
const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u), digest = z.string().regex(/^sha256:[a-f0-9]{64}$/u)
const label = z.string().min(1).max(512).regex(/^[^\u0000-\u001f\u007f]+$/u), path = z.string().min(1).max(4096)
const ref = z.string().max(512).regex(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u)
  .refine(s => !s.includes("..") && s.split("/").every(p => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock")))
const refs = z.record(ref, oid).refine(v => Object.keys(v).length > 0 && Object.keys(v).length <= 256)
const limits = {
  maxRepositories: z.number().int().min(1).max(32).default(16), maxDepth: z.number().int().min(0).max(16).default(8),
  maxLinks: z.number().int().min(0).max(100_000).default(10_000), maxLfsObjects: z.number().int().min(0).max(10_000).default(1024),
  maxObjects: z.number().int().min(1).max(100_000).default(20_000),
  maxStoredBytes: z.number().int().min(1).max(2 * MAX_BYTES).default(64 * 1024 * 1024),
  maxStoreEntries: z.number().int().min(1).max(200_000).default(40_000),
  maxUncompressedBytes: z.number().int().min(1).max(MAX_BYTES).default(64 * 1024 * 1024),
  maxPayloadBytes: z.number().int().min(1).max(MAX_BYTES).default(64 * 1024 * 1024),
  maxLfsBytes: z.number().int().min(0).max(MAX_BYTES).default(32 * 1024 * 1024),
  maxDurationMs: z.number().int().min(1).max(300_000).default(60_000),
}
const binding = z.strictObject({ parentRepositoryId: label, tree: oid, name: z.string().min(1).max(2048), commit: oid, repositoryId: label })
const requestSchema = z.strictObject({ schema: z.literal("usl-git-dependency-package-export/v1"), ownerNamespace: contractIri.max(512),
  rootRepositoryId: label, destinationParent: path, repositories: z.array(z.strictObject({ repositoryId: label, expectedHead: oid, expectedRefs: refs,
    objectFormat: z.enum(["sha1", "sha256"]), objectStores: z.array(path).min(1).max(16) })).min(1).max(32),
  submodules: z.array(binding).max(100_000), lfsSources: z.array(z.strictObject({ object: digest, path })).max(10_000), ...limits })
const repositoryRow = z.strictObject({ repositoryId: label, path: z.string().regex(/^repositories\/[a-f0-9]{64}$/u), manifestDigest: digest })
const lfsRow = z.strictObject({ object: digest, bytes: z.number().int().min(0).max(MAX_BYTES), path: z.string().regex(/^lfs\/[a-f0-9]{64}$/u) })
const packageSchema = z.strictObject({ schema: z.literal("usl-git-dependency-package/v1"), ownerNamespace: contractIri.max(512), rootRepositoryId: label,
  repositories: z.array(repositoryRow).min(1).max(32), submodules: z.array(binding).max(100_000), lfs: z.array(lfsRow).max(10_000),
  profile: z.literal("PINNED_RECURSIVE_GIT_HISTORY_AND_LFS_V1"), gitObjectClosure: z.literal("COMPLETE"),
  externalDependencyPayloads: z.literal("INCLUDED_AND_HASH_VERIFIED"), worktreeState: z.literal("NOT_CAPTURED"),
  authority: z.literal("NOT_GRANTED"), execution: z.literal("NOT_REQUESTED") })
export type GitDependencyPackageManifest = Readonly<z.infer<typeof packageSchema>>
const verifySchema = z.strictObject({ schema: z.literal("usl-git-dependency-package-verify/v1"), artifactPath: path,
  expectedPackageDigest: digest, allowedOwnerNamespace: contractIri.max(512), expectedRootRepositoryId: label, ...limits })
const importSchema = verifySchema.extend({ schema: z.literal("usl-git-dependency-package-import/v1"), destinationParent: path,
  destinationName: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u).refine(safeRestorePath) })
type Limits = z.infer<z.ZodObject<typeof limits>>
type Binding = z.infer<typeof binding>
type Captured = { row: z.infer<typeof repositoryRow>; manifest: GitObjectClosureManifest }
export class GitDependencyRequiredError extends Error {
  readonly code = "EXTERNAL_REQUIRED" as const
  constructor(message: string) { super(message); this.name = "GitDependencyRequiredError" }
}
function required(message: string): never { throw new GitDependencyRequiredError(message) }
const repoName = (id: string) => sha(Buffer.from(id)).slice(7)
const bindKey = (b: Pick<Binding, "parentRepositoryId" | "tree" | "name" | "commit">) => JSON.stringify([b.parentRepositoryId, b.tree, b.name, b.commit])
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
const timer = (duration: number) => {
  const start = performance.now(), wallEnd = Date.now() + duration
  const remaining = () => {
    const value = Math.min(wallEnd - Date.now(), duration - (performance.now() - start))
    if (value < 1) throw new Error("dependency package duration budget exceeded")
    return Math.max(1, Math.floor(value))
  }
  return { remaining, end: () => Date.now() + remaining() }
}
const exactEntries = async (root: string, expected: string[]) => {
  if (JSON.stringify((await readdir(root)).sort()) !== JSON.stringify([...expected].sort())) throw new Error("unexpected dependency package entry")
}
function unique<T>(rows: readonly T[], key: (row: T) => string, name: string) {
  const result = new Map<string, T>()
  for (const row of rows) { const id = key(row); if (result.has(id)) throw new Error(`duplicate ${name}`); result.set(id, row) }
  return result
}

/** All repositories must be selected by the root's versioned Git links. URLs are never identity. */
function checkGraph(root: string, repositories: ReadonlyMap<string, unknown>, links: readonly Binding[], budget: Limits) {
  if (!repositories.has(root)) throw new Error("root repository is not selected")
  if (repositories.size > budget.maxRepositories || links.length > budget.maxLinks) throw new Error("repository/link count budget exceeded")
  unique(links, bindKey, "submodule binding")
  const edges = new Map<string, Set<string>>()
  for (const link of links) {
    if (!repositories.has(link.parentRepositoryId) || !repositories.has(link.repositoryId)) required("submodule repository is not selected")
    const children = edges.get(link.parentRepositoryId) ?? new Set<string>(); children.add(link.repositoryId); edges.set(link.parentRepositoryId, children)
  }
  const visited = new Set<string>(), visiting = new Set<string>(), depths = new Map<string, number>()
  const visit = (id: string, depth: number) => {
    if (depth > budget.maxDepth) throw new Error("submodule recursion depth budget exceeded")
    if (visiting.has(id)) throw new Error("cyclic submodule repository bindings")
    // A shared child may be reached at a deeper level; don't let a shallow first
    // traversal hide a deeper path. Cycles are rejected before this shortcut.
    if ((depths.get(id) ?? -1) >= depth) return
    depths.set(id, depth); visiting.add(id); visited.add(id)
    for (const child of edges.get(id) ?? []) visit(child, depth + 1)
    visiting.delete(id)
  }
  visit(root, 0)
  if (visited.size !== repositories.size) throw new Error("unselected repository outside root dependency graph")
}

function requiredLfs(repositories: readonly Captured[]) {
  const all = new Map<string, number>(), byRepository = new Map<string, Map<string, number>>()
  for (const { row, manifest } of repositories) {
    const local = new Map<string, number>()
    for (const item of manifest.dependencies.lfsPointers) {
      const previous = all.get(item.object)
      if (previous !== undefined && previous !== item.bytes) throw new Error("inconsistent LFS pointer sizes for one object")
      all.set(item.object, item.bytes); local.set(item.object, item.bytes)
    }
    byRepository.set(row.repositoryId, local)
  }
  return { all, byRepository }
}
function checkCoverage(repositories: readonly Captured[], links: readonly Binding[]) {
  const bindings = unique(links, bindKey, "submodule binding"), seen = new Set<string>()
  for (const { row, manifest } of repositories) for (const dependency of manifest.dependencies.gitlinks) {
    const key = bindKey({ parentRepositoryId: row.repositoryId, ...dependency })
    if (!bindings.has(key)) required("versioned submodule Git link lacks an explicit repository binding")
    seen.add(key)
  }
  if (seen.size !== bindings.size) throw new Error("submodule binding does not match selected Git tree bytes")
}
function checkTotals(repositories: readonly Captured[], lfs: readonly z.infer<typeof lfsRow>[], budget: Limits) {
  let objects = 0, raw = 0, payload = 0, metadata = 0
  for (const { manifest } of repositories) {
    objects += manifest.objectCount; raw += manifest.uncompressedBytes; payload += manifest.bundleBytes
    metadata += Buffer.byteLength(JSON.stringify(manifest), "utf8")
  }
  for (const item of lfs) payload += item.bytes
  if (objects > budget.maxObjects || raw > budget.maxUncompressedBytes || payload > budget.maxPayloadBytes || metadata > META) throw new Error("aggregate dependency object/byte/metadata budget exceeded")
  const needed = requiredLfs(repositories), supplied = unique(lfs, row => row.object, "LFS object")
  if (supplied.size > budget.maxLfsObjects) throw new Error("LFS object count budget exceeded")
  for (const [object, bytes] of needed.all) {
    const item = supplied.get(object)
    if (!item) required("required LFS object bytes are not included")
    if (item.bytes !== bytes || item.path !== `lfs/${object.slice(7)}`) throw new Error("LFS object identity/size/path mismatch")
  }
  if (needed.all.size !== supplied.size) throw new Error("unselected LFS object")
  // Count each repository's own content store; shared pointers do not erase copy cost.
  let copies = 0
  for (const local of needed.byRepository.values()) for (const bytes of local.values()) copies += bytes
  if (!Number.isSafeInteger(copies) || copies > budget.maxLfsBytes) throw new Error("aggregate restored LFS byte budget exceeded")
  return { objects, raw, payload, copies, needed }
}

/** Checks bytes, independent pins and complete dependency declarations. Git fsck occurs on import. */
export async function verifyGitDependencyPackage(input: unknown) {
  const r = verifySchema.parse(contractSnapshot(input, META)), clock = timer(r.maxDurationMs)
  const root = await safeDirectory(r.artifactPath, clock.end()); await exactEntries(root, ["package.json", "repositories", "lfs"])
  const bytes = await regularBytes(join(root, "package.json"), META, clock.end())
  if (sha(bytes) !== r.expectedPackageDigest) throw new Error("independent dependency package digest mismatch")
  const manifest = packageSchema.parse(decode(bytes))
  if (manifest.ownerNamespace !== r.allowedOwnerNamespace || manifest.rootRepositoryId !== r.expectedRootRepositoryId) throw new Error("dependency package owner/root identity mismatch")
  const rows = unique(manifest.repositories, row => row.repositoryId, "repository")
  checkGraph(manifest.rootRepositoryId, rows, manifest.submodules, r)
  await safeDirectory(join(root, "repositories"), clock.end()); await safeDirectory(join(root, "lfs"), clock.end())
  await exactEntries(join(root, "repositories"), manifest.repositories.map(row => repoName(row.repositoryId)))
  await exactEntries(join(root, "lfs"), manifest.lfs.map(row => row.object.slice(7)))
  const repositories: Captured[] = []; let metadata = bytes.length
  for (const row of manifest.repositories) {
    if (row.path !== `repositories/${repoName(row.repositoryId)}`) throw new Error("repository path is not derived from its identity")
    const folder = await safeDirectory(join(root, row.path), clock.end()); await exactEntries(folder, ["manifest.json", "repo.bundle"])
    const raw = await regularBytes(join(folder, "manifest.json"), META - metadata, clock.end()); metadata += raw.length
    if (sha(raw) !== row.manifestDigest) throw new Error("repository manifest digest mismatch")
    const child = parseGitObjectClosureManifest(decode(raw))
    if (child.ownerNamespace !== manifest.ownerNamespace || child.repositoryId !== row.repositoryId) throw new Error("repository owner/identity mismatch")
    repositories.push({ row, manifest: child })
  }
  checkCoverage(repositories, manifest.submodules); const totals = checkTotals(repositories, manifest.lfs, r)
  for (const { row, manifest: child } of repositories) {
    const bundle = await regularBytes(join(root, row.path, "repo.bundle"), child.bundleBytes, clock.end())
    if (bundle.length !== child.bundleBytes || sha(bundle) !== child.bundleDigest) throw new Error("repository bundle bytes mismatch")
  }
  for (const item of manifest.lfs) {
    const raw = await regularBytes(join(root, item.path), item.bytes, clock.end())
    if (raw.length !== item.bytes || sha(raw) !== item.object) throw new Error("LFS payload digest/size mismatch")
  }
  return freezeContract({ artifactPath: root, packageDigest: sha(bytes), manifest, repositories,
    totals: { objects: totals.objects, uncompressedBytes: totals.raw, payloadBytes: totals.payload, restoredLfsBytes: totals.copies },
    verification: "BYTES_IDENTITY_AND_DEPENDENCY_DECLARATIONS_ONLY" as const })
}

/** Capture recursive, caller-bound histories and actual content-addressed LFS bytes. */
export async function exportGitDependencyPackage(input: unknown) {
  const r = requestSchema.parse(contractSnapshot(input, META)), clock = timer(r.maxDurationMs)
  const selected = unique(r.repositories, row => row.repositoryId, "repository"), sources = unique(r.lfsSources, row => row.object, "LFS source")
  checkGraph(r.rootRepositoryId, selected, r.submodules, r)
  if (sources.size > r.maxLfsObjects) throw new Error("LFS object count budget exceeded")
  const parent = await safeDirectory(r.destinationParent, clock.end())
  for (const repository of r.repositories) for (const value of repository.objectStores) {
    const store = await safeDirectory(value, clock.end())
    if (within(store, parent) || within(parent, store)) throw new Error("source object stores overlap package destination")
  }
  for (const source of r.lfsSources) {
    await safeDirectory(dirname(source.path), clock.end())
    if (within(parent, resolve(source.path))) throw new Error("LFS source overlaps package destination")
  }
  const id = randomUUID(), stage = join(parent, `.usl-git-dependencies-${id}`), artifactPath = join(parent, `usl-git-dependencies-${id}`)
  const proof = join(parent, `.usl-git-dependencies-proof-${id}`)
  await mkdir(stage, { mode: 0o700 })
  try {
    const folder = join(stage, "repositories"); await mkdir(folder, { mode: 0o700 }); await mkdir(join(stage, "lfs"), { mode: 0o700 })
    const repositories: Captured[] = []; let objects = 0, rawBytes = 0, bundles = 0, copied = 0, entries = 0
    for (const repository of r.repositories) {
      const result = await exportGitObjectClosure({ schema: "usl-git-object-closure-export/v1", ownerNamespace: r.ownerNamespace, ...repository,
        destinationParent: folder, maxObjects: r.maxObjects - objects, maxUncompressedBytes: r.maxUncompressedBytes - rawBytes,
        maxBundleBytes: r.maxPayloadBytes - bundles, maxStoredBytes: r.maxStoredBytes - copied, maxStoreEntries: r.maxStoreEntries - entries,
        maxDurationMs: clock.remaining() })
      objects += result.manifest.objectCount; rawBytes += result.manifest.uncompressedBytes; bundles += result.manifest.bundleBytes
      copied += result.sourceObservation.copiedBytes; entries += result.sourceObservation.inspectedEntries
      const name = repoName(repository.repositoryId), path = `repositories/${name}`
      await rename(result.artifactPath, join(folder, name))
      repositories.push({ row: { repositoryId: repository.repositoryId, path, manifestDigest: result.manifestDigest }, manifest: result.manifest })
    }
    checkCoverage(repositories, r.submodules)
    const needed = requiredLfs(repositories), lfs: z.infer<typeof lfsRow>[] = []
    for (const [object, bytes] of needed.all) {
      if (!sources.has(object)) required("required LFS bytes need an explicit local source")
      lfs.push({ object, bytes, path: `lfs/${object.slice(7)}` })
    }
    if (needed.all.size !== sources.size) throw new Error("unselected LFS source")
    checkTotals(repositories, lfs, r)
    for (const item of lfs) {
      const source = sources.get(item.object)!
      await safeDirectory(dirname(source.path), clock.end())
      const raw = await regularBytes(source.path, item.bytes, clock.end()).catch(error => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return required("required LFS source is missing")
        throw error
      })
      if (raw.length !== item.bytes || sha(raw) !== item.object) throw new Error("LFS source bytes differ from pinned pointer")
      await writeFile(join(stage, item.path), raw, { flag: "wx", mode: 0o600 })
    }
    const manifest = packageSchema.parse({ schema: "usl-git-dependency-package/v1", ownerNamespace: r.ownerNamespace, rootRepositoryId: r.rootRepositoryId,
      repositories: repositories.map(item => item.row).sort((a, b) => compare(a.repositoryId, b.repositoryId)),
      submodules: [...r.submodules].sort((a, b) => compare(bindKey(a), bindKey(b))), lfs: lfs.sort((a, b) => compare(a.object, b.object)),
      profile: "PINNED_RECURSIVE_GIT_HISTORY_AND_LFS_V1", gitObjectClosure: "COMPLETE", externalDependencyPayloads: "INCLUDED_AND_HASH_VERIFIED",
      worktreeState: "NOT_CAPTURED", authority: "NOT_GRANTED", execution: "NOT_REQUESTED" })
    const bytes = Buffer.from(JSON.stringify(manifest) + "\n")
    if (bytes.length > META) throw new Error("dependency package metadata budget exceeded")
    await writeFile(join(stage, "package.json"), bytes, { flag: "wx", mode: 0o600 })
    // This also proves each gitlink's commit exists in the explicitly bound child,
    // and each restored child owns the LFS objects required by its selected history.
    await mkdir(proof, { mode: 0o700 })
    await importGitDependencyPackage({ schema: "usl-git-dependency-package-import/v1", artifactPath: stage, expectedPackageDigest: sha(bytes),
      allowedOwnerNamespace: r.ownerNamespace, expectedRootRepositoryId: r.rootRepositoryId, destinationParent: proof, destinationName: "verified",
      ...Object.fromEntries(Object.keys(limits).map(key => [key, r[key as keyof typeof limits]])), maxDurationMs: clock.remaining() })
    await rm(proof, { recursive: true })
    await safeDirectory(parent, clock.end()); await safeDirectory(stage, clock.end()); await absent(artifactPath, "existing dependency package destination")
    clock.remaining(); await rename(stage, artifactPath)
    return freezeContract({ artifactPath, packageDigest: sha(bytes), manifest })
  } catch (error) { await rm(stage, { recursive: true, force: true }); await rm(proof, { recursive: true, force: true }); throw error }
}

/** Restore independent bare repositories and real LFS stores. No source URL/config is installed. */
export async function importGitDependencyPackage(input: unknown) {
  const r = importSchema.parse(contractSnapshot(input, META)), clock = timer(r.maxDurationMs)
  const { destinationParent: _, destinationName: __, ...verify } = r
  const checked = await verifyGitDependencyPackage({ ...verify, schema: "usl-git-dependency-package-verify/v1", maxDurationMs: clock.remaining() })
  const parent = await safeDirectory(r.destinationParent, clock.end())
  if (within(checked.artifactPath, parent) || within(parent, checked.artifactPath)) throw new Error("package and restore parent must be disjoint")
  const destination = join(parent, r.destinationName), stage = join(parent, `.usl-git-dependencies-import-${randomUUID()}`)
  await absent(destination, "existing dependency restore destination")
  await mkdir(stage, { mode: 0o700 }); let reservation: Awaited<ReturnType<typeof lstat>> | undefined
  try {
    const folder = join(stage, "repositories"); await mkdir(folder, { mode: 0o700 })
    const restored = new Map<string, string>()
    let objects = 0, rawBytes = 0, bundles = 0
    for (const { row, manifest } of checked.repositories) {
      const result = await importGitObjectClosure({ schema: "usl-git-object-closure-import/v1", artifactPath: join(checked.artifactPath, row.path),
        expectedManifestDigest: row.manifestDigest, allowedOwnerNamespace: r.allowedOwnerNamespace, expectedRepositoryId: row.repositoryId,
        destinationParent: folder, destinationName: repoName(row.repositoryId), maxObjects: r.maxObjects - objects,
        maxUncompressedBytes: r.maxUncompressedBytes - rawBytes, maxBundleBytes: r.maxPayloadBytes - bundles, maxDurationMs: clock.remaining() })
      objects += manifest.objectCount; rawBytes += manifest.uncompressedBytes; bundles += manifest.bundleBytes
      restored.set(row.repositoryId, result.repositoryPath)
    }
    for (const link of checked.manifest.submodules) {
      const child = restored.get(link.repositoryId)!
      if ((await git(child, ["cat-file", "-t", link.commit], clock.end())).trim() !== "commit") throw new Error("bound submodule target is not an included commit")
    }
    const needed = requiredLfs(checked.repositories)
    for (const [id, content] of needed.byRepository) for (const [object, bytes] of content) {
      const hash = object.slice(7), raw = await regularBytes(join(checked.artifactPath, "lfs", hash), bytes, clock.end())
      if (raw.length !== bytes || sha(raw) !== object) throw new Error("LFS payload changed before restore")
      const store = join(restored.get(id)!, "lfs", "objects", hash.slice(0, 2), hash.slice(2, 4))
      await mkdir(store, { recursive: true, mode: 0o700 }); await writeFile(join(store, hash), raw, { flag: "wx", mode: 0o600 })
    }
    // Recheck the package envelope after all asynchronous work; per-file reads
    // independently verify exact hashes immediately before their use.
    const current = await regularBytes(join(checked.artifactPath, "package.json"), META, clock.end())
    if (sha(current) !== checked.packageDigest) throw new Error("dependency package changed during restore")
    await writeFile(join(stage, "package.json"), current, { flag: "wx", mode: 0o600 })
    await safeDirectory(parent, clock.end()); await safeDirectory(stage, clock.end()); await absent(destination, "existing dependency restore destination")
    await mkdir(destination, { mode: 0o700 }); reservation = await lstat(destination)
    clock.remaining(); await rename(stage, destination); reservation = undefined
    return freezeContract({ destinationPath: destination, packageDigest: checked.packageDigest, manifest: checked.manifest,
      repositories: checked.repositories.map(({ row }) => ({ repositoryId: row.repositoryId, repositoryPath: join(destination, row.path) })),
      verification: "ISOLATED_GIT_FSCK_AND_LFS_HASHES" as const, worktreeState: "NOT_CAPTURED" as const,
      authority: "NOT_GRANTED" as const, execution: "NOT_REQUESTED" as const })
  } catch (error) {
    await rm(stage, { recursive: true, force: true })
    if (reservation) {
      const current = await lstat(destination).catch(() => undefined)
      if (current?.isDirectory() && !current.isSymbolicLink() && current.dev === reservation.dev && current.ino === reservation.ino && !(await readdir(destination)).length) await rmdir(destination)
    }
    throw error
  }
}
