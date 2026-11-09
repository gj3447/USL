import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { exportGitDependencyPackage, importGitDependencyPackage, verifyGitDependencyPackage, GitDependencyRequiredError } from "../src/addons/portable-transfer-git-dependency-package.js"
import { gitFixtureTemporary } from "./helpers/git-fixture-temp.js"

const env = () => {
  const value = { ...process.env }
  for (const key of Object.keys(value)) if (key.startsWith("GIT_")) delete value[key]
  return { ...value, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }
}
const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
  encoding: "utf8", env: env(), stdio: ["ignore", "pipe", "pipe"],
}).trim()
const hash = (raw: Uint8Array) => `sha256:${createHash("sha256").update(raw).digest("hex")}`
const commit = (root: string, message: string) => {
  git(root, "-c", "user.name=USL Test", "-c", "user.email=usl-test@example.invalid", "commit", "-qm", message)
  return git(root, "rev-parse", "HEAD")
}
async function fixture(t: TestContext, format: "sha1" | "sha256" = "sha1") {
  const root = await gitFixtureTemporary(t), sources = join(root, "sources"), exports = join(root, "exports"), restores = join(root, "restores")
  await Promise.all([sources, exports, restores].map(path => mkdir(path)))
  const body = Buffer.from("actual LFS content\n"), object = hash(body), lfsPath = join(sources, "payload")
  await writeFile(lfsPath, body)
  const repositories: { repositoryId: string; expectedHead: string; expectedRefs: Record<string, string>; objectFormat: "sha1" | "sha256"; objectStores: string[] }[] = []
  const submodules: { parentRepositoryId: string; tree: string; name: string; commit: string; repositoryId: string }[] = []
  const roots: Record<string, string> = {}, heads: Record<string, string> = {}, bases: Record<string, string> = {}
  for (const id of ["grand", "child", "root"]) {
    const directory = join(sources, id); roots[id] = directory; await mkdir(directory)
    git(directory, "init", "-q", "--initial-branch=main", `--object-format=${format}`)
    await writeFile(join(directory, "note.txt"), id + "\n"); git(directory, "add", "."); bases[id] = commit(directory, "base")
    if (id !== "child") {
      await writeFile(join(directory, "asset.bin"), `version https://git-lfs.github.com/spec/v1\noid ${object}\nsize ${body.length}\n`)
      await writeFile(join(directory, ".gitattributes"), "asset.bin filter=lfs -text\n")
    }
    const child = id === "root" ? "child" : id === "child" ? "grand" : undefined
    if (child) await writeFile(join(directory, ".gitmodules"), `[submodule "nested"]\n\tpath = nested\n\turl = https://example.invalid/private-${child}.git\n`)
    git(directory, "add", ".")
    if (child) git(directory, "update-index", "--add", "--cacheinfo", `160000,${heads[child]},nested`)
    const head = commit(directory, "dependencies"); heads[id] = head
    if (child) submodules.push({ parentRepositoryId: id, tree: git(directory, "rev-parse", "HEAD^{tree}"), name: "nested", commit: heads[child]!, repositoryId: child })
    repositories.push({ repositoryId: id, expectedHead: head, expectedRefs: { "refs/heads/main": head }, objectFormat: format, objectStores: [join(directory, ".git", "objects")] })
    // The package only receives object-store paths, never these executable settings.
    git(directory, "config", "filter.lfs.process", `touch ${join(root, "must-not-run")}`)
    git(directory, "config", "credential.helper", `!touch ${join(root, "must-not-run")}`)
  }
  const request = { schema: "usl-git-dependency-package-export/v1", ownerNamespace: "urn:usl:test:owner", rootRepositoryId: "root",
    destinationParent: exports, repositories, submodules, lfsSources: [{ object, path: lfsPath }] }
  return { root, sources, exports, restores, body, object, lfsPath, roots, heads, bases, request }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
type Exported = Awaited<ReturnType<typeof exportGitDependencyPackage>>
const verification = (out: Exported, extra: Record<string, unknown> = {}) => ({ schema: "usl-git-dependency-package-verify/v1",
  artifactPath: out.artifactPath, expectedPackageDigest: out.packageDigest, allowedOwnerNamespace: "urn:usl:test:owner", expectedRootRepositoryId: "root", ...extra })
const restore = (fx: Fixture, out: Exported, extra: Record<string, unknown> = {}) => importGitDependencyPackage({ ...verification(out),
  schema: "usl-git-dependency-package-import/v1", destinationParent: fx.restores, destinationName: "restored", ...extra })
const rewrite = async (out: Exported, edit: (manifest: any) => void) => {
  const path = join(out.artifactPath, "package.json"), value = JSON.parse(await readFile(path, "utf8")); edit(value)
  const raw = Buffer.from(JSON.stringify(value) + "\n"); await writeFile(path, raw); return hash(raw)
}

test("CP04 dependencies: recursive histories and actual LFS bytes survive deletion of all sources", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request)
  assert.equal(out.manifest.repositories.length, 3)
  assert.equal(out.manifest.lfs.length, 1)
  assert.equal(out.manifest.submodules.length, 2)
  assert.ok(!(await readFile(join(out.artifactPath, "package.json"), "utf8")).includes(fx.root))
  await rm(fx.sources, { recursive: true })
  const checked = await verifyGitDependencyPackage(verification(out))
  assert.equal(checked.totals.restoredLfsBytes, fx.body.length * 2)
  const result = await restore(fx, out)
  for (const row of result.repositories) {
    assert.equal(git(row.repositoryPath, "rev-parse", "HEAD"), fx.heads[row.repositoryId])
    assert.equal(git(row.repositoryPath, "show", "HEAD:note.txt"), row.repositoryId)
    assert.doesNotMatch(await readFile(join(row.repositoryPath, "config"), "utf8"), /remote|filter|credential|alternates/u)
    assert.deepEqual(await readdir(join(row.repositoryPath, "objects", "info")), [])
    if (row.repositoryId !== "child") {
      const oid = fx.object.slice(7)
      assert.deepEqual(await readFile(join(row.repositoryPath, "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid)), fx.body)
    }
  }
  await assert.rejects(readFile(join(fx.root, "must-not-run")), { code: "ENOENT" })
  assert.equal(result.verification, "ISOLATED_GIT_FSCK_AND_LFS_HASHES")
  assert.equal(result.worktreeState, "NOT_CAPTURED")
  assert.equal(result.authority, "NOT_GRANTED")
})

test("CP04 dependencies: missing versioned child bindings and missing LFS sources are external-required", async t => {
  const fx = await fixture(t)
  for (const update of [
    { repositories: fx.request.repositories.filter(row => row.repositoryId === "root"), submodules: [] },
    { repositories: fx.request.repositories.filter(row => row.repositoryId !== "grand") },
    { lfsSources: [] },
  ]) {
    await assert.rejects(exportGitDependencyPackage({ ...fx.request, ...update }), (error: unknown) => error instanceof GitDependencyRequiredError && error.code === "EXTERNAL_REQUIRED")
    assert.deepEqual(await readdir(fx.exports), [])
  }
})

test("CP04 dependencies: SHA-256 recursive repositories retain fixed gitlinks and LFS bytes", async t => {
  const fx = await fixture(t, "sha256"), out = await exportGitDependencyPackage(fx.request)
  await rm(fx.sources, { recursive: true }); const result = await restore(fx, out)
  for (const row of result.repositories) {
    assert.equal(git(row.repositoryPath, "rev-parse", "--show-object-format"), "sha256")
    assert.equal(git(row.repositoryPath, "rev-parse", "HEAD"), fx.heads[row.repositoryId])
  }
  assert.ok(result.manifest.submodules.every(link => link.commit.length === 64 && link.tree.length === 64))
})

test("CP04 dependencies: URL or an unselected commit in the source store is not an included submodule", async t => {
  const fx = await fixture(t)
  const repositories = fx.request.repositories.map(row => row.repositoryId === "child" ? { ...row, expectedHead: fx.bases.child!, expectedRefs: { "refs/heads/main": fx.bases.child! } } : row)
  // Only root->child is real in the selected old child history; grand is no longer selected.
  await assert.rejects(exportGitDependencyPackage({ ...fx.request, repositories: repositories.filter(row => row.repositoryId !== "grand"),
    submodules: fx.request.submodules.filter(row => row.parentRepositoryId === "root") }))
  assert.deepEqual(await readdir(fx.exports), [])
})

test("CP04 dependencies: cycles, depth and surplus repository bindings fail before publication", async t => {
  const fx = await fixture(t)
  await assert.rejects(exportGitDependencyPackage({ ...fx.request, maxDepth: 1 }), /depth/u)
  await assert.rejects(exportGitDependencyPackage({ ...fx.request, submodules: [...fx.request.submodules,
    { parentRepositoryId: "grand", repositoryId: "root", tree: fx.heads.grand, name: "cycle", commit: fx.heads.root }] }), /cyclic/u)
  await assert.rejects(exportGitDependencyPackage({ ...fx.request, repositories: [...fx.request.repositories,
    { ...fx.request.repositories[0], repositoryId: "unselected" }] }), /unselected repository/u)
  await assert.rejects(exportGitDependencyPackage({ ...fx.request, submodules: [...fx.request.submodules, fx.request.submodules[0]] }), /duplicate/u)
  assert.deepEqual(await readdir(fx.exports), [])
})

test("CP04 dependencies: LFS pointer bytes and sizes are verified, with no source symlink following", async t => {
  const fx = await fixture(t)
  await writeFile(fx.lfsPath, Buffer.alloc(fx.body.length, 7))
  await assert.rejects(exportGitDependencyPackage(fx.request), /LFS source bytes/u)
  await rm(fx.lfsPath)
  await assert.rejects(exportGitDependencyPackage(fx.request), GitDependencyRequiredError)
  const external = join(fx.root, "external"); await writeFile(external, fx.body); await symlink(external, fx.lfsPath)
  await assert.rejects(exportGitDependencyPackage(fx.request), /file type|symlink/u)
  assert.deepEqual(await readdir(fx.exports), [])
})

test("CP04 dependencies: aggregate budgets include shared LFS copies and all repositories", async t => {
  const fx = await fixture(t)
  const count = fx.request.repositories.reduce((n, row) => n + git(fx.roots[row.repositoryId]!, "rev-list", "--objects", "--no-object-names", row.expectedHead).split("\n").length, 0)
  for (const limits of [{ maxLfsBytes: fx.body.length }, { maxObjects: count - 1 }, { maxPayloadBytes: 1 }, { maxRepositories: 2 },
    { maxLinks: 1 }, { maxLfsObjects: 0 }, { maxStoreEntries: 1 }, { maxDurationMs: 1 }]) {
    await assert.rejects(exportGitDependencyPackage({ ...fx.request, ...limits }))
    assert.deepEqual(await readdir(fx.exports), [])
  }
  const out = await exportGitDependencyPackage({ ...fx.request, maxLfsBytes: fx.body.length * 2, maxObjects: count })
  assert.equal(out.manifest.lfs[0]?.bytes, fx.body.length)
})

test("CP04 dependencies: independent package/owner/root pins and caller import budgets are enforced", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request)
  for (const extra of [{ expectedPackageDigest: `sha256:${"0".repeat(64)}` }, { allowedOwnerNamespace: "urn:other" },
    { expectedRootRepositoryId: "child" }, { maxObjects: 1 }, { maxLfsBytes: fx.body.length }, { maxDepth: 1 }, { destinationName: "../escape" }]) {
    await assert.rejects(restore(fx, out, extra)); assert.deepEqual(await readdir(fx.restores), [])
  }
})

test("CP04 dependencies: corrupted and missing LFS payloads cannot be replaced by pointers", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request), payload = join(out.artifactPath, out.manifest.lfs[0]!.path)
  await writeFile(payload, Buffer.alloc(fx.body.length, 1))
  await assert.rejects(restore(fx, out), /LFS payload/u)
  await rm(payload)
  await assert.rejects(restore(fx, out), /entry/u)
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 dependencies: repinned false LFS declarations disagree with actual Git pointer bytes", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request)
  const pin = await rewrite(out, m => { m.lfs[0].bytes++ })
  await assert.rejects(restore(fx, out, { expectedPackageDigest: pin }), /LFS object identity\/size/u)
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 dependencies: removing a required submodule edge cannot promote an incomplete package", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request)
  const pin = await rewrite(out, m => { m.submodules = m.submodules.filter((row: any) => row.parentRepositoryId !== "child") })
  await assert.rejects(restore(fx, out, { expectedPackageDigest: pin }), /unselected repository/u)
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 dependencies: repinned bundle corruption still fails independent Git verification", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request), row = out.manifest.repositories[0]!
  const folder = join(out.artifactPath, row.path), bytes = await readFile(join(folder, "repo.bundle")), truncated = bytes.subarray(0, bytes.length - 20)
  await writeFile(join(folder, "repo.bundle"), truncated)
  const child = JSON.parse(await readFile(join(folder, "manifest.json"), "utf8")); child.bundleBytes = truncated.length; child.bundleDigest = hash(truncated)
  const childBytes = Buffer.from(JSON.stringify(child) + "\n"); await writeFile(join(folder, "manifest.json"), childBytes)
  const pin = await rewrite(out, m => { m.repositories.find((r: any) => r.repositoryId === row.repositoryId).manifestDigest = hash(childBytes) })
  // A byte verifier is explicitly weaker than independent Git restoration.
  assert.equal((await verifyGitDependencyPackage(verification(out, { expectedPackageDigest: pin }))).verification, "BYTES_IDENTITY_AND_DEPENDENCY_DECLARATIONS_ONLY")
  await assert.rejects(restore(fx, out, { expectedPackageDigest: pin }))
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 dependencies: existing owner destinations and artifact symlinks are preserved/rejected", async t => {
  const fx = await fixture(t), out = await exportGitDependencyPackage(fx.request)
  await mkdir(join(fx.restores, "restored")); await writeFile(join(fx.restores, "restored", "owner"), "keep")
  await assert.rejects(restore(fx, out), /existing/u)
  assert.equal(await readFile(join(fx.restores, "restored", "owner"), "utf8"), "keep")
  const row = out.manifest.lfs[0]!, payload = join(out.artifactPath, row.path), external = join(fx.root, "external")
  await writeFile(external, await readFile(payload)); await rm(payload); await symlink(external, payload)
  await assert.rejects(restore(fx, out, { destinationName: "different" }), /file type|symlink/u)
  assert.deepEqual(await readdir(fx.restores), ["restored"])
})
