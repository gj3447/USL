import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { exportGitObjectClosure, importGitObjectClosure } from "../src/addons/portable-transfer-git-dependencies.js"
import { gitFixtureTemporary } from "./helpers/git-fixture-temp.js"

const environment = () => {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key]
  return { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }
}
const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
  encoding: "utf8", env: environment(), stdio: ["ignore", "pipe", "pipe"],
}).trim()
const hash = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`
const commit = (root: string, message: string) => {
  git(root, "add", "."); git(root, "-c", "user.name=USL Test", "-c", "user.email=usl-test@example.invalid", "commit", "-qm", message)
  return git(root, "rev-parse", "HEAD")
}
async function fixture(t: TestContext, format: "sha1" | "sha256" = "sha1") {
  const root = await gitFixtureTemporary(t), source = join(root, "source"), exports = join(root, "exports"), restores = join(root, "restores")
  await Promise.all([source, exports, restores].map(p => mkdir(p)))
  git(source, "init", "-q", "--initial-branch=main", `--object-format=${format}`)
  await writeFile(join(source, "note.txt"), "first\n"); const first = commit(source, "first")
  await writeFile(join(source, "note.txt"), "second\n"); const head = commit(source, "second")
  return { root, source, exports, restores, head, first, format, store: join(source, ".git", "objects") }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
const request = (fx: Fixture, extra: Record<string, unknown> = {}) => ({ schema: "usl-git-object-closure-export/v1",
  ownerNamespace: "urn:usl:test:owner", repositoryId: "test.repository", expectedHead: fx.head,
  expectedRefs: { "refs/heads/main": fx.head }, objectFormat: fx.format, objectStores: [fx.store], destinationParent: fx.exports, ...extra })
type Exported = Awaited<ReturnType<typeof exportGitObjectClosure>>
const restore = (fx: Fixture, out: Exported, extra: Record<string, unknown> = {}) => importGitObjectClosure({ schema: "usl-git-object-closure-import/v1",
  artifactPath: out.artifactPath, expectedManifestDigest: out.manifestDigest, allowedOwnerNamespace: "urn:usl:test:owner", expectedRepositoryId: "test.repository",
  destinationParent: fx.restores, destinationName: "restored.git", ...extra })
const rewriteManifest = async (out: Exported, update: (m: any) => void) => {
  const path = join(out.artifactPath, "manifest.json"), m = JSON.parse(await readFile(path, "utf8")); update(m)
  const bytes = Buffer.from(JSON.stringify(m) + "\n"); await writeFile(path, bytes); return hash(bytes)
}

test("CP04 objects: explicit alternates closure restores after deleting every source store", async t => {
  const fx = await fixture(t), borrower = join(fx.root, "borrower")
  git(fx.root, "clone", "--shared", "--no-checkout", fx.source, borrower)
  const borrowedStore = join(borrower, ".git", "objects")
  assert.match(await readFile(join(borrowedStore, "info", "alternates"), "utf8"), /source/u)
  await assert.rejects(exportGitObjectClosure(request(fx, { objectStores: [borrowedStore] })))
  assert.deepEqual(await readdir(fx.exports), [])
  const marker = join(fx.root, "must-not-run")
  git(borrower, "config", "filter.hostile.process", `touch ${marker}`)
  git(borrower, "config", "credential.helper", `!touch ${marker}`)
  const out = await exportGitObjectClosure(request(fx, { objectStores: [borrowedStore, fx.store] }))
  assert.ok(!(await readFile(join(out.artifactPath, "manifest.json"), "utf8")).includes(fx.root))
  await Promise.all([rm(fx.source, { recursive: true }), rm(borrower, { recursive: true })])
  const result = await restore(fx, out)
  assert.equal(git(result.repositoryPath, "show", `${fx.head}:note.txt`), "second")
  assert.equal(git(result.repositoryPath, "show", `${fx.first}:note.txt`), "first")
  assert.equal(git(result.repositoryPath, "rev-parse", "--is-shallow-repository"), "false")
  assert.deepEqual(await readdir(join(result.repositoryPath, "objects", "info")), [])
  assert.doesNotMatch(await readFile(join(result.repositoryPath, "config"), "utf8"), /remote|filter|credential/u)
  await assert.rejects(readFile(marker), { code: "ENOENT" })
  assert.equal(result.manifest.gitObjectClosure, "COMPLETE")
  assert.equal(result.worktreeState, "NOT_CAPTURED")
})

test("CP04 objects: shallow history requires the missing ancestors from explicit stores", async t => {
  const fx = await fixture(t), shallow = join(fx.root, "shallow")
  git(fx.root, "clone", "--depth=1", "--no-checkout", `file://${fx.source}`, shallow)
  assert.equal(git(shallow, "rev-parse", "--is-shallow-repository"), "true")
  const store = join(shallow, ".git", "objects")
  await assert.rejects(exportGitObjectClosure(request(fx, { objectStores: [store] })))
  const out = await exportGitObjectClosure(request(fx, { objectStores: [store, fx.store] }))
  await Promise.all([rm(fx.source, { recursive: true }), rm(shallow, { recursive: true })])
  const result = await restore(fx, out)
  assert.equal(git(result.repositoryPath, "rev-list", "--count", "HEAD"), "2")
  assert.equal(git(result.repositoryPath, "show", `${fx.first}:note.txt`), "first")
})

test("CP04 objects: actual filtered clone cannot fetch missing blobs implicitly", async t => {
  const fx = await fixture(t), partial = join(fx.root, "partial")
  git(fx.source, "config", "uploadpack.allowFilter", "true")
  git(fx.root, "clone", "--filter=blob:none", "--no-checkout", `file://${fx.source}`, partial)
  const store = join(partial, ".git", "objects")
  assert.ok((await readdir(join(store, "pack"))).some(name => name.endsWith(".promisor")))
  await assert.rejects(exportGitObjectClosure(request(fx, { objectStores: [store] })))
  const out = await exportGitObjectClosure(request(fx, { objectStores: [store, fx.store] }))
  await Promise.all([rm(fx.source, { recursive: true }), rm(partial, { recursive: true })])
  const result = await restore(fx, out)
  assert.equal(git(result.repositoryPath, "show", "HEAD:note.txt"), "second")
  assert.ok(!(await readdir(join(result.repositoryPath, "objects", "pack"))).some(name => name.endsWith(".promisor")))
})

test("CP04 objects: SHA-256 identity survives independent bundle restore", async t => {
  const fx = await fixture(t, "sha256"), out = await exportGitObjectClosure(request(fx))
  await rm(fx.source, { recursive: true }); const result = await restore(fx, out)
  assert.equal(git(result.repositoryPath, "rev-parse", "--show-object-format"), "sha256")
  assert.equal(git(result.repositoryPath, "rev-parse", "HEAD"), fx.head)
  assert.equal(git(result.repositoryPath, "show", "HEAD:note.txt"), "second")
})

test("CP04 objects: LFS pointers and gitlinks remain explicit uncaptured dependencies", async t => {
  const fx = await fixture(t), lfsObject = "a".repeat(64)
  await writeFile(join(fx.source, "asset.bin"), `version https://git-lfs.github.com/spec/v1\noid sha256:${lfsObject}\nsize 123\n`)
  git(fx.source, "add", "asset.bin")
  git(fx.source, "update-index", "--add", "--cacheinfo", `160000,${fx.first},module`)
  git(fx.source, "-c", "user.name=USL Test", "-c", "user.email=usl-test@example.invalid", "commit", "-qm", "dependencies")
  fx.head = git(fx.source, "rev-parse", "HEAD")
  const out = await exportGitObjectClosure(request(fx))
  assert.equal(out.manifest.dependencies.gitlinks.length, 1)
  assert.equal(out.manifest.dependencies.gitlinks[0]?.commit, fx.first)
  assert.equal(out.manifest.dependencies.lfsPointers[0]?.object, `sha256:${lfsObject}`)
  assert.equal(out.manifest.dependencies.lfsPointers[0]?.bytes, 123)
  await rm(fx.source, { recursive: true }); const result = await restore(fx, out)
  assert.equal(result.externalDependencyPayloads, "NOT_CAPTURED")
  assert.equal(result.worktreeState, "NOT_CAPTURED")
  assert.equal(result.authority, "NOT_GRANTED")
})

test("CP04 objects: packed input exports only the selected histories", async t => {
  const fx = await fixture(t)
  git(fx.source, "checkout", "--orphan", "unselected")
  git(fx.source, "rm", "-rf", ".")
  await writeFile(join(fx.source, "private.txt"), "unselected data\n")
  const other = commit(fx.source, "not selected")
  git(fx.source, "checkout", "main"); git(fx.source, "repack", "-ad")
  const out = await exportGitObjectClosure(request(fx)); await rm(fx.source, { recursive: true })
  const result = await restore(fx, out)
  assert.throws(() => git(result.repositoryPath, "cat-file", "-e", other))
  assert.equal(git(result.repositoryPath, "show", "HEAD:note.txt"), "second")
})

test("CP04 objects: byte/object/time budgets clean only unpublished owned staging", async t => {
  const fx = await fixture(t)
  const sentinel = join(fx.exports, "owner-file"); await writeFile(sentinel, "keep")
  for (const limits of [{ maxObjects: 1 }, { maxStoredBytes: 1 }, { maxUncompressedBytes: 1 }, { maxBundleBytes: 1 }, { maxDurationMs: 1 }]) {
    await assert.rejects(exportGitObjectClosure(request(fx, limits)))
    assert.deepEqual(await readdir(fx.exports), ["owner-file"])
  }
  assert.equal(await readFile(sentinel, "utf8"), "keep")
  assert.equal(git(fx.source, "rev-parse", "HEAD"), fx.head)
})

test("CP04 objects: symlink stores, object files, duplicates and overlapping destinations fail closed", async t => {
  const fx = await fixture(t), alias = join(fx.root, "alias")
  await symlink(fx.store, alias, "dir")
  await assert.rejects(exportGitObjectClosure(request(fx, { objectStores: [alias] })), /symlink/u)
  await assert.rejects(exportGitObjectClosure(request(fx, { objectStores: [fx.store, fx.store] })), /distinct/u)
  await assert.rejects(exportGitObjectClosure(request(fx, { destinationParent: fx.store })), /disjoint/u)
  const files = await readdir(fx.store), bucket = files.find(x => /^[a-f0-9]{2}$/u.test(x))!
  const file = (await readdir(join(fx.store, bucket)))[0]!, source = join(fx.store, bucket, file), outside = join(fx.root, "outside")
  await writeFile(outside, await readFile(source)); await rm(source); await symlink(outside, source)
  await assert.rejects(exportGitObjectClosure(request(fx)), /symlink/u)
  assert.deepEqual(await readdir(fx.exports), [])
})

test("CP04 objects: owner/manifest pins, import budgets and an existing destination are enforced", async t => {
  const fx = await fixture(t), out = await exportGitObjectClosure(request(fx))
  for (const extra of [{ expectedManifestDigest: `sha256:${"0".repeat(64)}` }, { allowedOwnerNamespace: "urn:other" },
    { expectedRepositoryId: "other" }, { maxObjects: 1 }, { maxUncompressedBytes: 1 }, { destinationName: "../escape" }]) {
    await assert.rejects(restore(fx, out, extra)); assert.deepEqual(await readdir(fx.restores), [])
  }
  await mkdir(join(fx.restores, "restored.git")); await writeFile(join(fx.restores, "restored.git", "owner"), "keep")
  await assert.rejects(restore(fx, out), /existing/u)
  assert.equal(await readFile(join(fx.restores, "restored.git", "owner"), "utf8"), "keep")
})

test("CP04 objects: independent Git verification rejects corrupted bundles even with repinned hashes", async t => {
  const fx = await fixture(t), out = await exportGitObjectClosure(request(fx)), path = join(out.artifactPath, "repo.bundle")
  const raw = await readFile(path), truncated = raw.subarray(0, raw.length - 20); await writeFile(path, truncated)
  const pin = await rewriteManifest(out, m => { m.bundleDigest = hash(truncated); m.bundleBytes = truncated.length })
  await assert.rejects(restore(fx, out, { expectedManifestDigest: pin }))
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 objects: external dependency declarations are checked against actual tree/blob bytes", async t => {
  const fx = await fixture(t), out = await exportGitObjectClosure(request(fx))
  const pin = await rewriteManifest(out, m => { m.dependencies.gitlinks.push({ tree: fx.head, name: "fake", commit: fx.head }) })
  await assert.rejects(restore(fx, out, { expectedManifestDigest: pin }), /dependency manifest/u)
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 objects: extra unselected pack objects cannot evade closure budgets", async t => {
  const fx = await fixture(t), out = await exportGitObjectClosure(request(fx))
  const extra = execFileSync("/usr/bin/git", ["-C", fx.source, "hash-object", "-w", "--stdin"], { input: "unselected\n", encoding: "utf8", env: environment() }).trim()
  const ids = git(fx.source, "rev-list", "--objects", "--no-object-names", fx.head) + "\n" + extra + "\n"
  const pack = execFileSync("/usr/bin/git", ["-C", fx.source, "pack-objects", "--stdout"], { input: ids, env: environment() })
  const original = await readFile(join(out.artifactPath, "repo.bundle")), end = original.indexOf("\n\n") + 2
  const altered = Buffer.concat([original.subarray(0, end), pack]); await writeFile(join(out.artifactPath, "repo.bundle"), altered)
  const pin = await rewriteManifest(out, m => { m.bundleDigest = hash(altered); m.bundleBytes = altered.length })
  await assert.rejects(restore(fx, out, { expectedManifestDigest: pin }), /unselected objects/u)
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 objects: legacy and extended LFS pointers are rejected rather than hidden", async t => {
  for (const body of [
    `version https://hawser.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 1\n`,
    `version https://git-lfs.github.com/spec/v1\next-0-test sha256:${"b".repeat(64)}\noid sha256:${"a".repeat(64)}\nsize 1\n`,
  ]) {
    const fx = await fixture(t)
    await writeFile(join(fx.source, "asset.bin"), body); fx.head = commit(fx.source, "unsupported pointer")
    await assert.rejects(exportGitObjectClosure(request(fx)), /LFS pointer/u)
    assert.deepEqual(await readdir(fx.exports), [])
  }
})
