/** CP04 object prerequisite closure. Explicit local stores only; no workspace capture or fetch. */
import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, opendir, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { z } from "zod"
import { contractDigest, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { gitTransferInternals } from "./portable-transfer-git.js"

const { git, runGit, safeDirectory, regularBytes, absent, within, sha, deadline, safeRestorePath } = gitTransferInternals
const META = 4 * 1024 * 1024, MAX_BYTES = 128 * 1024 * 1024
const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/u)
const label = z.string().min(1).max(512).regex(/^[^\u0000-\u001f\u007f]+$/u)
const path = z.string().min(1).max(4096)
const ref = z.string().max(512).regex(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u)
  .refine(s => !s.includes("..") && s.split("/").every(p => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock")))
const refs = z.record(ref, oid).refine(v => Object.keys(v).length > 0 && Object.keys(v).length <= 256)
const identity = { ownerNamespace: contractIri.max(512), repositoryId: label }
const pins = { expectedHead: oid, expectedRefs: refs, objectFormat: z.enum(["sha1", "sha256"]) }
const budgets = {
  maxObjects: z.number().int().min(1).max(100_000).default(10_000),
  maxUncompressedBytes: z.number().int().min(1).max(MAX_BYTES).default(32 * 1024 * 1024),
  maxBundleBytes: z.number().int().min(1).max(MAX_BYTES).default(32 * 1024 * 1024),
  maxDurationMs: z.number().int().min(1).max(300_000).default(60_000),
}
const exportSchema = z.strictObject({ schema: z.literal("usl-git-object-closure-export/v1"), ...identity, ...pins, ...budgets,
  objectStores: z.array(path).min(1).max(16), destinationParent: path,
  maxStoredBytes: z.number().int().min(1).max(2 * MAX_BYTES).default(64 * 1024 * 1024),
  maxStoreEntries: z.number().int().min(1).max(200_000).default(20_000),
})
const dependencySchema = z.strictObject({
  // Object IDs alone are not a submodule repository identity or permission.
  gitlinks: z.array(z.strictObject({ tree: oid, name: z.string().max(2048), commit: oid })).max(100_000),
  lfsPointers: z.array(z.strictObject({ blob: oid, object: digest, bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) })).max(100_000),
})
const manifestSchema = z.strictObject({ schema: z.literal("usl-git-object-closure/v1"), ...identity, ...pins,
  profile: z.literal("PINNED_GIT_OBJECTS_ONLY_V1"), prerequisites: z.array(oid).length(0),
  objectCount: z.number().int().min(1).max(100_000), uncompressedBytes: z.number().int().min(1).max(MAX_BYTES),
  bundleBytes: z.number().int().min(1).max(MAX_BYTES), bundleDigest: digest, dependencies: dependencySchema,
  gitObjectClosure: z.literal("COMPLETE"), externalDependencyPayloads: z.literal("NOT_CAPTURED"),
  worktreeState: z.literal("NOT_CAPTURED"), authority: z.literal("NOT_GRANTED"), execution: z.literal("NOT_REQUESTED"),
})
export type GitObjectClosureManifest = Readonly<z.infer<typeof manifestSchema>>
const importSchema = z.strictObject({ schema: z.literal("usl-git-object-closure-import/v1"), artifactPath: path,
  expectedManifestDigest: digest, allowedOwnerNamespace: contractIri.max(512), expectedRepositoryId: label,
  destinationParent: path, destinationName: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u).refine(safeRestorePath), ...budgets })
type Pins = z.infer<z.ZodObject<typeof pins>>
type Budget = z.infer<z.ZodObject<typeof budgets>>
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes)
const checkPins = (p: Pins) => {
  const width = p.objectFormat === "sha1" ? 40 : 64
  if ([p.expectedHead, ...Object.values(p.expectedRefs)].some(x => x.length !== width)) throw new Error("object format and pinned OID width differ")
}
/** Structure and OID-width validation only; not a payload, identity or authority check. */
export function parseGitObjectClosureManifest(input: unknown): GitObjectClosureManifest {
  const value = manifestSchema.parse(contractSnapshot(input, META)); checkPins(value)
  return freezeContract(value)
}
const json = (bytes: Buffer): unknown => JSON.parse(decode(bytes))
const entries = async (root: string, expected: string[]) => {
  if ((await readdir(root)).sort().join("\n") !== [...expected].sort().join("\n")) throw new Error("unexpected object closure artifact entry")
}
const init = async (root: string, format: string, end: number) => {
  await mkdir(root, { mode: 0o700 })
  await git(root, ["init", "--bare", "--template=", `--object-format=${format}`], end)
}
const setRefs = async (root: string, p: Pins, end: number) => {
  for (const id of new Set([p.expectedHead, ...Object.values(p.expectedRefs)])) {
    if ((await git(root, ["cat-file", "-t", id], end)).trim() !== "commit") throw new Error("pinned tip must be a commit")
  }
  for (const [name, id] of Object.entries(p.expectedRefs)) await git(root, ["update-ref", name, id], end)
  await git(root, ["update-ref", "--no-deref", "HEAD", p.expectedHead], end)
}

/** Copy only inert loose objects and pack/index pairs into a private bare reader.
 * Never give Git the source config, shallow file, alternates, promisor metadata,
 * hooks, URLs or credentials. Every additional store is an explicit caller input.
 */
async function copyStores(stores: string[], reader: string, r: Pick<z.infer<typeof exportSchema>, "objectFormat" | "maxStoredBytes" | "maxStoreEntries">, end: number) {
  let bytes = 0, count = 0
  const copied = new Map<string, string>(), width = r.objectFormat === "sha1" ? 40 : 64
  for (const store of stores) {
    const stack = [store]
    while (stack.length) {
      const directory = stack.pop()!
      await safeDirectory(directory, end)
      for await (const item of await opendir(directory)) {
        deadline(end)
        if (++count > r.maxStoreEntries) throw new Error("object store entry budget exceeded")
        if (item.isSymbolicLink() || (!item.isDirectory() && !item.isFile())) throw new Error("object store symlink or special entry")
        const source = join(directory, item.name)
        if (directory === store) {
          if (item.name === "info" && item.isDirectory()) continue // Never follow alternates or commit-graph metadata.
          if (item.isDirectory() && (item.name === "pack" || /^[a-f0-9]{2}$/u.test(item.name))) { stack.push(source); continue }
          throw new Error("unsupported object store root entry")
        }
        if (!item.isFile()) throw new Error("unexpected nested object store directory")
        const bucket = directory.slice(store.length + 1)
        const pack = new RegExp(`^pack-[a-f0-9]{${width}}\\.(pack|idx)$`, "u")
        const auxiliary = new RegExp(`^pack-[a-f0-9]{${width}}\\.(rev|bitmap|keep|promisor)$`, "u")
        if (bucket === "pack" && (auxiliary.test(item.name) || item.name === "multi-pack-index")) continue
        if (bucket === "pack" ? !pack.test(item.name) : !new RegExp(`^[a-f0-9]{${width - 2}}$`, "u").test(item.name)) throw new Error("unsupported object store file")
        await safeDirectory(dirname(source), end)
        const raw = await regularBytes(source, r.maxStoredBytes - bytes, end)
        bytes += raw.length
        if (bytes > r.maxStoredBytes) throw new Error("stored object byte budget exceeded")
        const key = `${bucket}/${item.name}`, hash = sha(raw)
        const previous = copied.get(key)
        if (previous !== undefined) {
          if (previous !== hash) throw new Error("conflicting object store bytes")
          continue
        }
        await mkdir(join(reader, "objects", bucket), { recursive: true, mode: 0o700 })
        await writeFile(join(reader, "objects", key), raw, { flag: "wx", mode: 0o600 }); copied.set(key, hash)
      }
    }
  }
  return { copiedBytes: bytes, inspectedEntries: count }
}

/** @internal Shared inert object-store reader; callers must retain aggregate budgets and owner scope. */
export const gitObjectClosureInternals = Object.freeze({ init, copyStores, setRefs })

async function inspect(root: string, p: Pins, b: Budget, end: number) {
  const tips = [...new Set([p.expectedHead, ...Object.values(p.expectedRefs)])]
  const ids = (await git(root, ["rev-list", "--objects", "--no-object-names", ...tips], end, (b.maxObjects + 1) * 66)).trim().split("\n")
  if (!ids.length || ids.length > b.maxObjects || new Set(ids).size !== ids.length || ids.some(id => !oid.safeParse(id).success)) throw new Error("object closure count or identity mismatch")
  const sizing = decode(await runGit(root, ["cat-file", "--batch-check"], end, (b.maxObjects + 1) * 100, ids.join("\n") + "\n")).trim().split("\n")
  if (sizing.length !== ids.length) throw new Error("missing prerequisite object")
  const objects = sizing.map((line, index) => {
    const m = /^([a-f0-9]+) (commit|tree|blob|tag) ([0-9]+)$/u.exec(line)
    if (!m || m[1] !== ids[index]) throw new Error("missing prerequisite object")
    return { id: m[1]!, type: m[2]!, bytes: Number(m[3]) }
  })
  const total = objects.reduce((n, o) => n + o.bytes, 0)
  if (!Number.isSafeInteger(total) || total < 1 || total > b.maxUncompressedBytes) throw new Error("uncompressed object byte budget exceeded")
  const raw = await runGit(root, ["cat-file", "--batch"], end, total + objects.length * 100 + 1, ids.join("\n") + "\n")
  const dependencies: z.infer<typeof dependencySchema> = { gitlinks: [], lfsPointers: [] }
  let at = 0
  for (const o of objects) {
    deadline(end)
    const eol = raw.indexOf(10, at)
    if (eol < 0 || raw.subarray(at, eol).toString("ascii") !== `${o.id} ${o.type} ${o.bytes}`) throw new Error("object framing mismatch")
    const body = raw.subarray(eol + 1, eol + 1 + o.bytes); at = eol + 1 + o.bytes
    if (body.length !== o.bytes || raw[at++] !== 10) throw new Error("truncated object bytes")
    if (createHash(p.objectFormat).update(`${o.type} ${o.bytes}\0`).update(body).digest("hex") !== o.id) throw new Error("object bytes do not match OID")
    if (o.type === "tree") {
      let cursor = 0
      const width = p.objectFormat === "sha1" ? 20 : 32
      while (cursor < body.length) {
        const space = body.indexOf(32, cursor), nul = body.indexOf(0, space + 1)
        if (space < cursor || nul < space || nul + 1 + width > body.length) throw new Error("malformed tree object")
        const mode = body.subarray(cursor, space).toString("ascii")
        if (mode === "160000") dependencies.gitlinks.push({ tree: o.id, name: decode(body.subarray(space + 1, nul)), commit: body.subarray(nul + 1, nul + 1 + width).toString("hex") })
        cursor = nul + 1 + width
      }
    } else if (o.type === "blob" && /^version https:\/\/(?:git-lfs|hawser)\.github\.com\/spec\//u.test(body.subarray(0, 80).toString("ascii"))) {
      // Extension pointers require another explicit profile; never hide them as ordinary files.
      const match = /^version https:\/\/git-lfs.github.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize (0|[1-9][0-9]*)\n$/u.exec(decode(body))
      if (!match || !Number.isSafeInteger(Number(match[2]))) throw new Error("unsupported LFS pointer format")
      dependencies.lfsPointers.push({ blob: o.id, object: `sha256:${match[1]}`, bytes: Number(match[2]) })
    }
  }
  if (at !== raw.length) throw new Error("unexpected object payload bytes")
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
  dependencies.gitlinks.sort((a, b) => compare(a.tree, b.tree) || compare(a.name, b.name))
  dependencies.lfsPointers.sort((a, b) => compare(a.blob, b.blob))
  dependencySchema.parse(dependencies)
  return { objectCount: ids.length, uncompressedBytes: total, dependencies }
}

/** Exports selected complete Git histories from bounded, explicitly named object stores.
 * Supplying a shallow/partial store is allowed only if all missing objects are also
 * supplied. Submodule commits and LFS objects remain explicit external dependencies.
 */
export async function exportGitObjectClosure(input: unknown) {
  const r = exportSchema.parse(contractSnapshot(input, META)), end = Date.now() + r.maxDurationMs
  checkPins(r)
  const parent = await safeDirectory(r.destinationParent, end), stores: string[] = []
  for (const value of r.objectStores) {
    const store = await safeDirectory(value, end)
    if (stores.includes(store) || within(store, parent) || within(parent, store)) throw new Error("object stores and destination must be distinct and disjoint")
    stores.push(store)
  }
  const name = `usl-git-objects-${randomUUID()}`, stage = join(parent, `.${name}`), artifactPath = join(parent, name)
  await mkdir(stage, { mode: 0o700 })
  try {
    const reader = join(stage, "reader.git"); await init(reader, r.objectFormat, end)
    const sourceObservation = await copyStores(stores, reader, r, end)
    await setRefs(reader, r, end)
    const closure = await inspect(reader, r, r, end)
    const bundle = await runGit(reader, ["bundle", "create", "--version=3", "-", ...Object.keys(r.expectedRefs), "HEAD"], end, r.maxBundleBytes)
    await writeFile(join(stage, "repo.bundle"), bundle, { flag: "wx", mode: 0o600 })
    const manifest = manifestSchema.parse({ schema: "usl-git-object-closure/v1", ownerNamespace: r.ownerNamespace, repositoryId: r.repositoryId,
      expectedHead: r.expectedHead, expectedRefs: r.expectedRefs, objectFormat: r.objectFormat, profile: "PINNED_GIT_OBJECTS_ONLY_V1", prerequisites: [],
      ...closure, bundleBytes: bundle.length, bundleDigest: sha(bundle), gitObjectClosure: "COMPLETE", externalDependencyPayloads: "NOT_CAPTURED",
      worktreeState: "NOT_CAPTURED", authority: "NOT_GRANTED", execution: "NOT_REQUESTED" })
    const bytes = Buffer.from(JSON.stringify(manifest) + "\n")
    if (bytes.length > META) throw new Error("closure metadata budget exceeded")
    await writeFile(join(stage, "manifest.json"), bytes, { flag: "wx", mode: 0o600 })
    // Prove prerequisites with an independent empty Git database, not the source reader/cache.
    const verified = join(stage, "verified.git"); await init(verified, r.objectFormat, end)
    await verifyBundle(stage, verified, manifest, r, end)
    await rm(reader, { recursive: true }); await rm(verified, { recursive: true })
    await safeDirectory(parent, end); await safeDirectory(stage, end); await absent(artifactPath, "existing closure destination")
    deadline(end); await rename(stage, artifactPath)
    return freezeContract({ artifactPath, manifestDigest: sha(bytes), manifest, sourceObservation })
  } catch (error) { await rm(stage, { recursive: true, force: true }); throw error }
}

async function verifyBundle(artifact: string, repository: string, m: GitObjectClosureManifest, b: Budget, end: number) {
  const bundle = await regularBytes(join(artifact, "repo.bundle"), b.maxBundleBytes, end)
  if (bundle.length !== m.bundleBytes || sha(bundle) !== m.bundleDigest) throw new Error("bundle bytes differ from manifest")
  // Copy the verified bytes once, then make Git read only this private file.
  const local = join(repository, "input.bundle"); await writeFile(local, bundle, { flag: "wx", mode: 0o600 })
  await git(repository, ["bundle", "verify", local], end)
  const heads = (await git(repository, ["bundle", "list-heads", local], end, META)).trim().split("\n")
  const expected = Object.entries({ ...m.expectedRefs, HEAD: m.expectedHead }).map(([name, id]) => `${id} ${name}`).sort()
  if (JSON.stringify(heads.sort()) !== JSON.stringify(expected)) throw new Error("bundle refs differ from pinned refs")
  await git(repository, ["bundle", "unbundle", local], end)
  await setRefs(repository, m, end)
  const observed = await inspect(repository, m, b, end)
  const stored = (await git(repository, ["cat-file", "--batch-all-objects", "--batch-check"], end, (b.maxObjects + 1) * 100)).trim().split("\n")
  const storedBytes = stored.reduce((n, row) => {
    const match = /^([a-f0-9]+) (commit|tree|blob|tag) ([0-9]+)$/u.exec(row)
    if (!match) throw new Error("invalid restored object inventory")
    return n + Number(match[3])
  }, 0)
  if (stored.length !== observed.objectCount || storedBytes !== observed.uncompressedBytes) throw new Error("bundle contains unselected objects outside declared closure")
  if (observed.objectCount !== m.objectCount || observed.uncompressedBytes !== m.uncompressedBytes || contractDigest(observed.dependencies) !== contractDigest(m.dependencies)) throw new Error("object closure or external dependency manifest mismatch")
  await git(repository, ["fsck", "--strict", "--no-reflogs", "--no-dangling"], end)
  await rm(local)
}

/** Restore an independent bare repository; never restore a worktree, filter or remote config. */
export async function importGitObjectClosure(input: unknown) {
  const r = importSchema.parse(contractSnapshot(input, META)), end = Date.now() + r.maxDurationMs
  const artifact = await safeDirectory(r.artifactPath, end), parent = await safeDirectory(r.destinationParent, end)
  if (within(artifact, parent) || within(parent, artifact)) throw new Error("artifact and restore parent must be disjoint")
  await entries(artifact, ["manifest.json", "repo.bundle"])
  const bytes = await regularBytes(join(artifact, "manifest.json"), META, end)
  if (sha(bytes) !== r.expectedManifestDigest) throw new Error("independent manifest digest mismatch")
  const manifest = manifestSchema.parse(json(bytes)); checkPins(manifest)
  if (manifest.ownerNamespace !== r.allowedOwnerNamespace || manifest.repositoryId !== r.expectedRepositoryId) throw new Error("owner or repository identity mismatch")
  if (manifest.objectCount > r.maxObjects || manifest.uncompressedBytes > r.maxUncompressedBytes || manifest.bundleBytes > r.maxBundleBytes) throw new Error("object closure exceeds import budget")
  const destination = join(parent, r.destinationName), stage = join(parent, `.usl-git-objects-import-${randomUUID()}`)
  await absent(destination, "existing restore destination")
  let reservation: Awaited<ReturnType<typeof lstat>> | undefined
  try {
    await init(stage, manifest.objectFormat, end); await verifyBundle(artifact, stage, manifest, r, end)
    await safeDirectory(parent, end); await safeDirectory(stage, end); await absent(destination, "existing restore destination")
    // Atomically reserve the caller's name. rename alone could replace an empty
    // directory created by another writer after the earlier absence check.
    await mkdir(destination, { mode: 0o700 }); reservation = await lstat(destination)
    deadline(end); await rename(stage, destination)
    reservation = undefined
    return freezeContract({ repositoryPath: destination, manifestDigest: sha(bytes), manifest, verification: "ISOLATED_GIT_FSCK_AND_OBJECT_DIGESTS" as const,
      worktreeState: "NOT_CAPTURED" as const, externalDependencyPayloads: "NOT_CAPTURED" as const, authority: "NOT_GRANTED" as const, execution: "NOT_REQUESTED" as const })
  } catch (error) {
    await rm(stage, { recursive: true, force: true })
    if (reservation) {
      const current = await lstat(destination).catch(() => undefined)
      if (current?.isDirectory() && !current.isSymbolicLink() && current.dev === reservation.dev && current.ino === reservation.ino && !(await readdir(destination)).length) {
        await rmdir(destination)
      }
    }
    throw error
  }
}
