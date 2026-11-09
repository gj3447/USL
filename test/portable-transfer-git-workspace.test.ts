import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmod, mkdir, readFile, readdir, readlink, rename, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { gitFixtureTemporary } from "./helpers/git-fixture-temp.js"
import { decodeGitWorkspaceIndex } from "../src/addons/git-workspace-index.js"
import { exportGitWorkspacePackage, importGitWorkspacePackage, recheckGitWorkspaceRestore, verifyGitWorkspacePackage } from "../src/addons/portable-transfer-git-workspace.js"

const hash = (bytes: Uint8Array | string) => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const git = (root: string, args: readonly string[], input?: string) => {
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key]
  return execFileSync("/usr/bin/git", ["-C", root, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8", env: { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" },
    ...(input === undefined ? {} : { input }), stdio: ["pipe", "pipe", "pipe"],
  }).trimEnd()
}
const commit = (root: string, message: string) => { git(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", message]); return git(root, ["rev-parse", "HEAD"]) }
const pointer = (body: Buffer) => `version https://git-lfs.github.com/spec/v1\noid ${hash(body)}\nsize ${body.length}\n`
async function fixture(t: TestContext, format: "sha1" | "sha256" = "sha1", sparse = true) {
  const base = await gitFixtureTemporary(t), sources = join(base, "sources"), output = join(base, "output"), restores = join(base, "restores")
  await Promise.all([sources, output, restores].map(p => mkdir(p)))
  const root = join(sources, "root"), child = join(root, "module"); await mkdir(root)
  git(root, ["init", "--template=", "--initial-branch=main", `--object-format=${format}`])
  await mkdir(join(root, "selected")); await mkdir(join(root, "omitted"))
  for (const [path, body] of [["selected/note.txt", "base"], ["selected/delete.txt", "delete later"], ["selected/run.sh", "script bytes"], ["omitted/file.txt", "sparse original"]]) await writeFile(join(root, path!), body!)
  const oldLfs = Buffer.from("old LFS payload\n"), newLfs = Buffer.from("new LFS payload\n")
  await writeFile(join(root, "asset.bin"), pointer(oldLfs)); await writeFile(join(root, ".gitattributes"), "asset.bin filter=lfs -text\n")
  await writeFile(join(root, ".gitignore"), "ignored.txt\n")
  git(root, ["add", "."]); commit(root, "base")
  const childOrigin = join(sources, "child"); await mkdir(childOrigin); git(childOrigin, ["init", "--template=", "--initial-branch=main", `--object-format=${format}`])
  await writeFile(join(childOrigin, "child.txt"), "child base"); git(childOrigin, ["add", "."]); const childHead = commit(childOrigin, "child")
  await writeFile(join(root, ".gitmodules"), '[submodule "module"]\n path = module\n url = https://example.invalid/unavailable.git\n')
  git(root, ["add", ".gitmodules"]); git(root, ["update-index", "--add", "--cacheinfo", `160000,${childHead},module`]); const rootHead = commit(root, "module")
  if (sparse) git(root, ["sparse-checkout", "set", "--cone", "--sparse-index", "selected"])
  await rename(childOrigin, child)
  await writeFile(join(root, "selected/note.txt"), "staged"); git(root, ["add", "selected/note.txt"]); await writeFile(join(root, "selected/note.txt"), "working")
  await rm(join(root, "selected/delete.txt")); await chmod(join(root, "selected/run.sh"), 0o700)
  await symlink("note.txt", join(root, "selected/link")); git(root, ["add", "selected/link"])
  await writeFile(join(root, "asset.bin"), pointer(newLfs)); git(root, ["add", "asset.bin"]); await writeFile(join(root, "asset.bin"), newLfs)
  await writeFile(join(root, "explicit.txt"), "selected untracked"); await writeFile(join(root, "ignored.txt"), "explicit ignored data"); await writeFile(join(root, "unselected.txt"), "must remain unselected")
  await writeFile(join(child, "child.txt"), "child staged"); git(child, ["add", "child.txt"]); await writeFile(join(child, "child.txt"), "child working")
  await writeFile(join(child, "untracked.txt"), "child selected")
  const oldLfsFile = join(sources, "old-lfs"); await writeFile(oldLfsFile, oldLfs)
  const marker = join(base, "filter-must-not-run")
  for (const repo of [root, child]) {
    git(repo, ["config", "filter.lfs.process", `touch ${marker}`]); git(repo, ["config", "credential.helper", `!touch ${marker}`]); git(repo, ["config", "core.fsmonitor", `touch ${marker}`])
  }
  const repositories = [{ repositoryId: "root", expectedHead: rootHead, expectedRefs: { "refs/heads/main": rootHead }, objectFormat: format, objectStores: [join(root, ".git/objects")] },
    { repositoryId: "child", expectedHead: childHead, expectedRefs: { "refs/heads/main": childHead }, objectFormat: format, objectStores: [join(child, ".git/objects")] }]
  const request = { schema: "usl-git-workspace-export/v1", ownerNamespace: "urn:test:workspace-owner", rootRepositoryId: "root", destinationParent: output, repositories,
    worktrees: [{ worktreeId: "main", repositoryId: "root", sourceRoot: root, path: "main", expectedHead: rootHead, expectedBranch: "refs/heads/main" as string | null, selectedUntracked: ["explicit.txt", "ignored.txt"] },
      { worktreeId: "child", repositoryId: "child", sourceRoot: child, path: "main/module", expectedHead: childHead, expectedBranch: "refs/heads/main" as string | null, selectedUntracked: ["untracked.txt"] }],
    historicalLinks: [{ parentRepositoryId: "root", tree: git(root, ["rev-parse", "HEAD^{tree}"]), name: "module", commit: childHead, repositoryId: "child" }],
    mounts: [{ parentWorktreeId: "main", path: "module", repositoryId: "child", childWorktreeId: "child" as string | null }], lfsSources: [{ object: hash(oldLfs), path: oldLfsFile }] }
  return { base, sources, output, restores, root, child, marker, rootHead, childHead, oldLfs, newLfs, request }
}
type Exported = Awaited<ReturnType<typeof exportGitWorkspacePackage>>
const pins = (out: Exported, extra: Record<string, unknown> = {}) => ({ schema: "usl-git-workspace-verify/v1", artifactPath: out.artifactPath, expectedPackageDigest: out.packageDigest,
  allowedOwnerNamespace: "urn:test:workspace-owner", expectedRootRepositoryId: "root", ...extra })
const restore = (fx: Awaited<ReturnType<typeof fixture>>, out: Exported, extra: Record<string, unknown> = {}) => importGitWorkspacePackage({ ...pins(out), schema: "usl-git-workspace-import/v1", destinationParent: fx.restores, destinationName: "restored", ...extra })

for (const format of ["sha1", "sha256"] as const) test(`CP04 workspace: ${format} recursive dirty, sparse, symlink and hydrated LFS state survives loss of every source`, async t => {
  const fx = await fixture(t, format), before = await readFile(join(fx.root, ".git/index")), out = await exportGitWorkspacePackage(fx.request)
  assert.deepEqual(await readFile(join(fx.root, ".git/index")), before)
  assert.equal((await verifyGitWorkspacePackage(pins(out))).verification, "BYTES_IDENTITY_AND_DEPENDENCIES_ONLY")
  const metadata = await readFile(join(out.artifactPath, "manifest.json"), "utf8"); assert.equal(metadata.includes(fx.sources), false)
  await rm(fx.sources, { recursive: true }); const result = await restore(fx, out), root = join(result.destinationPath, "worktrees/main"), child = join(root, "module")
  assert.equal(git(root, ["rev-parse", "HEAD"]), fx.rootHead); assert.equal(git(child, ["rev-parse", "HEAD"]), fx.childHead)
  assert.equal(git(root, ["show", ":selected/note.txt"]), "staged"); assert.equal(await readFile(join(root, "selected/note.txt"), "utf8"), "working")
  assert.equal(git(child, ["show", ":child.txt"]), "child staged"); assert.equal(await readFile(join(child, "child.txt"), "utf8"), "child working")
  assert.equal(await readFile(join(child, "untracked.txt"), "utf8"), "child selected")
  assert.equal(await readlink(join(root, "selected/link")), "note.txt")
  assert.deepEqual(await readFile(join(root, "asset.bin")), fx.newLfs)
  assert.equal(git(root, ["show", ":asset.bin"]), pointer(fx.newLfs).trimEnd())
  assert.equal(await readFile(join(root, "explicit.txt"), "utf8"), "selected untracked"); assert.equal(await readFile(join(root, "ignored.txt"), "utf8"), "explicit ignored data")
  await assert.rejects(readFile(join(root, "unselected.txt")), /ENOENT/u); await assert.rejects(readFile(join(root, "selected/delete.txt")), /ENOENT/u)
  await assert.rejects(readFile(join(root, "omitted/file.txt")), /ENOENT/u)
  const admin = git(root, ["rev-parse", "--absolute-git-dir"]), index = decodeGitWorkspaceIndex(await readFile(join(admin, "index")), format)
  assert.equal(index.entries.find(e => e.path === "omitted/file.txt")?.skipWorktree, true)
  assert.equal(git(root, ["config", "--bool", "core.sparseCheckout"]), "true")
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
  for (const bytes of [fx.oldLfs, fx.newLfs]) { const object = hash(bytes).slice(7); assert.deepEqual(await readFile(join(common, "lfs/objects", object.slice(0, 2), object.slice(2, 4), object)), bytes) }
  assert.doesNotMatch(await readFile(join(common, "config"), "utf8"), /filter|credential|remote|fsmonitor/u)
  await assert.rejects(readFile(fx.marker), /ENOENT/u)
  await rm(out.artifactPath, { recursive: true }); assert.equal((await recheckGitWorkspaceRestore(result)).packageDigest, out.packageDigest)
  await assert.rejects(recheckGitWorkspaceRestore(structuredClone(result)), /copied/u)
  await writeFile(join(root, "selected/note.txt"), "changed after restore")
  await assert.rejects(recheckGitWorkspaceRestore(result), /changed/u)
})

test("CP04 workspace: split index and intent-to-add keep logical flags without copying source cache paths", async t => {
  const fx = await fixture(t, "sha1", false)
  await writeFile(join(fx.child, "intent.txt"), "intent working"); git(fx.child, ["add", "-N", "intent.txt"])
  git(fx.child, ["update-index", "--assume-unchanged", "child.txt"]); git(fx.child, ["update-index", "--split-index"])
  const out = await exportGitWorkspacePackage(fx.request); await rm(fx.sources, { recursive: true }); const result = await restore(fx, out), root = join(result.destinationPath, "worktrees/main/module")
  const index = decodeGitWorkspaceIndex(await readFile(join(git(root, ["rev-parse", "--absolute-git-dir"]), "index")), "sha1")
  assert.equal(index.split, false); assert.equal(index.entries.find(e => e.path === "intent.txt")?.intentToAdd, true)
  assert.equal(index.entries.find(e => e.path === "child.txt")?.assumeValid, true); assert.equal(await readFile(join(root, "intent.txt"), "utf8"), "intent working")
})

test("CP04 workspace: shallow/promisor/alternates sources require explicit object closure and leave no source dependency", async t => {
  const fx = await fixture(t), store = join(fx.root, ".git/objects"), cache = join(fx.sources, "prerequisite-cache")
  await rename(store, cache); await mkdir(store); await mkdir(join(store, "info")); await writeFile(join(store, "info/alternates"), cache + "\n")
  await writeFile(join(fx.root, ".git/shallow"), fx.rootHead + "\n")
  git(fx.root, ["config", "extensions.partialClone", "origin"]); git(fx.root, ["config", "remote.origin.promisor", "true"])
  await assert.rejects(exportGitWorkspacePackage(fx.request))
  fx.request.repositories[0]!.objectStores.push(cache)
  const out = await exportGitWorkspacePackage(fx.request); await rm(fx.sources, { recursive: true }); const result = await restore(fx, out)
  const root = join(result.destinationPath, "worktrees/main"), common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
  assert.equal(git(root, ["rev-list", "--count", "HEAD"]), "2"); assert.equal(git(root, ["rev-parse", "--is-shallow-repository"]), "false")
  await assert.rejects(readFile(join(common, "objects/info/alternates")), /ENOENT/u)
})

test("CP04 workspace: missing LFS, unbound submodules, cycles and limits never publish a partial package", async t => {
  const fx = await fixture(t)
  for (const change of [{ lfsSources: [] }, { mounts: [] }, { maxDepth: 0 }, { maxPayloadBytes: 100 }, { maxEntries: 1 }, { maxDurationMs: 1 },
    { mounts: [{ ...fx.request.mounts[0], repositoryId: "root" }] }]) {
    await assert.rejects(exportGitWorkspacePackage({ ...fx.request, ...change }))
    assert.deepEqual(await readdir(fx.output), [])
  }
})

test("CP04 workspace: owner pins, existing destinations and opaque verification handles are enforced", async t => {
  const fx = await fixture(t), out = await exportGitWorkspacePackage(fx.request)
  await assert.rejects(verifyGitWorkspacePackage(pins(out, { allowedOwnerNamespace: "urn:other:owner" })), /owner/u)
  await assert.rejects(verifyGitWorkspacePackage(pins(out, { expectedPackageDigest: hash("wrong") })), /pin/u)
  await mkdir(join(fx.restores, "restored")); await writeFile(join(fx.restores, "restored/keep"), "existing owner data")
  await assert.rejects(restore(fx, out)); assert.equal(await readFile(join(fx.restores, "restored/keep"), "utf8"), "existing owner data")
})

test("CP04 workspace: changed payload bytes cannot be substituted for a pinned staged or working file", async t => {
  const fx = await fixture(t), out = await exportGitWorkspacePackage(fx.request), file = join(out.artifactPath, "payloads", hash("working").slice(7))
  await writeFile(file, "corrupt"); await assert.rejects(restore(fx, out), /hash|length/u)
  assert.deepEqual(await readdir(fx.restores), [])
})

test("CP04 workspace: an unsafe symlink chain is rejected without reading its outside target", async t => {
  const fx = await fixture(t); await symlink(".", join(fx.root, "alias")); await symlink("alias/../outside", join(fx.root, "escape"))
  fx.request.worktrees[0]!.selectedUntracked.push("alias", "escape")
  await assert.rejects(exportGitWorkspacePackage(fx.request), /symlink escapes/u); assert.deepEqual(await readdir(fx.output), [])
})

test("CP04 workspace: changing source bytes after state capture aborts coordinated publication", async t => {
  const fx = await fixture(t); let changed = false, busy = false
  const timer = setInterval(() => {
    if (changed || busy) return; busy = true
    void (async () => {
      const folder = (await readdir(fx.output)).find(n => n.startsWith(".usl-workspace-export-")); if (!folder) return
      const file = join(fx.output, folder, "states", hash("main").slice(7) + ".json")
      try { await readFile(file) } catch { return }
      await writeFile(join(fx.root, "selected/note.txt"), "late source drift"); changed = true
    })().catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }).finally(() => { busy = false })
  }, 5)
  t.after(() => clearInterval(timer))
  await assert.rejects(exportGitWorkspacePackage(fx.request), /source.*changed/u)
  assert.equal(changed, true); assert.deepEqual(await readdir(fx.output), [])
})

test("CP04 workspace: a resealed parent cannot claim a child-owned file is absent while materializing that child", async t => {
  const fx = await fixture(t), out = await exportGitWorkspacePackage(fx.request)
  const file = join(out.artifactPath, "manifest.json"), manifest = JSON.parse(await readFile(file, "utf8"))
  const parentRow = manifest.worktrees.find((w: { worktreeId: string }) => w.worktreeId === "main")
  const parentPath = join(out.artifactPath, "states", hash("main").slice(7) + ".json"), parentState = JSON.parse(await readFile(parentPath, "utf8"))
  const childState = JSON.parse(await readFile(join(out.artifactPath, "states", hash("child").slice(7) + ".json"), "utf8"))
  parentState.index = parentState.index.filter((e: { path: string }) => e.path !== "module")
  parentState.index.push({ ...childState.index.find((e: { path: string }) => e.path === "child.txt"), path: "module/child.txt" })
  parentState.working.push({ path: "module/child.txt", kind: "ABSENT" })
  const bytes = Buffer.from(JSON.stringify(parentState) + "\n"); await writeFile(parentPath, bytes); parentRow.stateDigest = hash(bytes)
  const sealed = Buffer.from(JSON.stringify(manifest) + "\n"); await writeFile(file, sealed)
  await assert.rejects(restore(fx, out, { expectedPackageDigest: hash(sealed) }), /submodule|ownership|working/u)
})

test("CP04 workspace: separate linked worktrees retain distinct sparse patterns and branch attachments", async t => {
  const fx = await fixture(t), other = join(fx.sources, "other")
  git(fx.root, ["worktree", "add", "--no-checkout", "--detach", other, fx.rootHead])
  git(other, ["-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.smudge=", "read-tree", "--reset", "-u", "HEAD"])
  git(other, ["-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.smudge=", "sparse-checkout", "set", "--cone", "--sparse-index", "omitted"])
  assert.equal(await readFile(join(other, "omitted/file.txt"), "utf8"), "sparse original")
  fx.request.worktrees.push({ worktreeId: "other", repositoryId: "root", sourceRoot: other, path: "other", expectedHead: fx.rootHead, expectedBranch: null, selectedUntracked: [] })
  fx.request.mounts.push({ parentWorktreeId: "other", path: "module", repositoryId: "child", childWorktreeId: null })
  const out = await exportGitWorkspacePackage(fx.request); await rm(fx.sources, { recursive: true }); const result = await restore(fx, out)
  const main = join(result.destinationPath, "worktrees/main"), second = join(result.destinationPath, "worktrees/other")
  assert.equal(git(main, ["symbolic-ref", "HEAD"]), "refs/heads/main")
  assert.throws(() => git(second, ["symbolic-ref", "-q", "HEAD"]))
  assert.equal(await readFile(join(second, "omitted/file.txt"), "utf8"), "sparse original")
  await assert.rejects(readFile(join(second, "selected/note.txt")), /ENOENT/u)
  assert.equal(git(main, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), git(second, ["rev-parse", "--path-format=absolute", "--git-common-dir"]))
  const patterns = (root: string) => readFile(join(git(root, ["rev-parse", "--absolute-git-dir"]), "info/sparse-checkout"), "utf8")
  assert.notEqual(await patterns(main), await patterns(second))
})

test("CP04 workspace: unresolved stages and resolve-undo blobs remain readable after source deletion", async t => {
  const fx = await fixture(t), bodies = ["conflict base", "conflict ours", "conflict theirs"], objects = bodies.map(raw => git(fx.child, ["hash-object", "-w", "--stdin"], raw))
  for (const path of ["conflict.txt", "resolved.txt"]) {
    git(fx.child, ["update-index", "--index-info"], objects.map((id, i) => `100644 ${id} ${i + 1}\t${path}\n`).join(""))
    await writeFile(join(fx.child, path), "working conflict view")
  }
  git(fx.child, ["update-index", "--add", "--cacheinfo", "100644", objects[1]!, "resolved.txt"])
  const before = git(fx.child, ["ls-files", "--resolve-undo", "-z"]), out = await exportGitWorkspacePackage(fx.request)
  await rm(fx.sources, { recursive: true }); const result = await restore(fx, out), child = join(result.destinationPath, "worktrees/main/module")
  assert.equal(git(child, ["ls-files", "--resolve-undo", "-z"]), before)
  assert.equal(git(child, ["ls-files", "--unmerged", "--", "conflict.txt"]).split("\n").length, 3)
  for (const [i, id] of objects.entries()) assert.equal(git(child, ["cat-file", "blob", id]), bodies[i])
  assert.equal(await readFile(join(child, "conflict.txt"), "utf8"), "working conflict view")
})

test("CP04 workspace: a child HEAD ahead of the parent gitlink retains both distinct revisions", async t => {
  const fx = await fixture(t), childHead = commit(fx.child, "advance child")
  fx.request.repositories[1]!.expectedHead = childHead; fx.request.repositories[1]!.expectedRefs["refs/heads/main"] = childHead; fx.request.worktrees[1]!.expectedHead = childHead
  const out = await exportGitWorkspacePackage(fx.request); await rm(fx.sources, { recursive: true }); const result = await restore(fx, out), root = join(result.destinationPath, "worktrees/main")
  assert.ok(git(root, ["ls-files", "--stage", "--", "module"]).includes(fx.childHead))
  assert.equal(git(join(root, "module"), ["rev-parse", "HEAD"]), childHead)
  assert.equal(git(join(root, "module"), ["cat-file", "-t", fx.childHead]), "commit")
})

test("CP04 workspace: an unselected child commit in the source cache cannot satisfy a staged gitlink", async t => {
  const fx = await fixture(t), extra = git(fx.child, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit-tree", git(fx.child, ["rev-parse", "HEAD^{tree}"]), "-p", fx.childHead], "unselected\n")
  git(fx.root, ["update-index", "--add", "--cacheinfo", `160000,${extra},module`])
  await assert.rejects(exportGitWorkspacePackage(fx.request)); assert.deepEqual(await readdir(fx.output), [])
})

test("CP04 workspace: a staged gitlink deletion may become ordinary parent-owned files without a current child mount", async t => {
  const fx = await fixture(t), saved = join(fx.sources, "saved-child")
  await rename(fx.child, saved); await mkdir(fx.child); await writeFile(join(fx.child, "plain.txt"), "parent-owned replacement")
  git(fx.root, ["update-index", "--force-remove", "module"])
  const blob = git(fx.root, ["hash-object", "-w", "--stdin"], "parent-owned replacement")
  git(fx.root, ["update-index", "--add", "--cacheinfo", `100644,${blob},module/plain.txt`])
  fx.request.repositories[1]!.objectStores = [join(saved, ".git/objects")]; fx.request.worktrees = fx.request.worktrees.filter(w => w.worktreeId !== "child"); fx.request.mounts = []
  const out = await exportGitWorkspacePackage(fx.request); await rm(fx.sources, { recursive: true }); const result = await restore(fx, out), root = join(result.destinationPath, "worktrees/main")
  assert.equal(await readFile(join(root, "module/plain.txt"), "utf8"), "parent-owned replacement")
  assert.equal(git(root, ["show", ":module/plain.txt"]), "parent-owned replacement")
  assert.equal(result.manifest.repositories.length, 2, "historical child closure remains included")
})

test("CP04 workspace: non-cone sparse pattern bytes and omission flags are retained", async t => {
  const fx = await fixture(t, "sha1", false)
  git(fx.root, ["-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.smudge=", "sparse-checkout", "set", "--no-cone", "--no-sparse-index", "/selected/", "/asset.bin", "/.gitattributes", "/.gitmodules", "/.gitignore"])
  const pattern = await readFile(join(fx.root, ".git/info/sparse-checkout")), out = await exportGitWorkspacePackage(fx.request)
  await rm(fx.sources, { recursive: true }); const result = await restore(fx, out), root = join(result.destinationPath, "worktrees/main"), admin = git(root, ["rev-parse", "--absolute-git-dir"])
  assert.deepEqual(await readFile(join(admin, "info/sparse-checkout")), pattern)
  assert.equal(git(root, ["config", "--bool", "core.sparseCheckoutCone"]), "false")
  await assert.rejects(readFile(join(root, "omitted/file.txt")), /ENOENT/u)
})

test("CP04 workspace: in-progress operation metadata and configuration includes remain explicit holds", async t => {
  const fx = await fixture(t)
  await writeFile(join(fx.child, ".git/MERGE_HEAD"), fx.childHead + "\n")
  await assert.rejects(exportGitWorkspacePackage(fx.request), /in-progress/u); await rm(join(fx.child, ".git/MERGE_HEAD"))
  git(fx.child, ["config", "include.path", join(fx.base, "not-authorized-config")])
  await assert.rejects(exportGitWorkspacePackage(fx.request), /includes/u)
  assert.deepEqual(await readdir(fx.output), [])
})

test("CP04 workspace: concurrent imports reserve the destination once and preserve the successful tree", async t => {
  const fx = await fixture(t), out = await exportGitWorkspacePackage(fx.request)
  const results = await Promise.allSettled([restore(fx, out), restore(fx, out)])
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1)
  const result = results.find(r => r.status === "fulfilled")!; if (result.status === "fulfilled") assert.equal((await recheckGitWorkspaceRestore(result.value)).packageDigest, out.packageDigest)
})

test("CP04 workspace: a long symlink chain cannot bypass the confinement check by exhausting its resolver", async t => {
  const fx = await fixture(t)
  for (let i = 0; i <= 42; i++) { const path = `alias${i}`; await symlink(i === 42 ? "." : `alias${i + 1}`, join(fx.root, path)); fx.request.worktrees[0]!.selectedUntracked.push(path) }
  await symlink("alias0/../outside", join(fx.root, "escape")); fx.request.worktrees[0]!.selectedUntracked.push("escape")
  await assert.rejects(exportGitWorkspacePackage(fx.request), /symlink resolution budget/u)
  assert.deepEqual(await readdir(fx.output), [])
})

test("CP04 workspace: recheck detects modified Git configuration without invoking its callback", async t => {
  const fx = await fixture(t), out = await exportGitWorkspacePackage(fx.request), result = await restore(fx, out), root = join(result.destinationPath, "worktrees/main")
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), path = join(common, "config")
  await writeFile(path, await readFile(path, "utf8") + `\n[core]\n fsmonitor = touch ${fx.marker}\n`)
  await assert.rejects(recheckGitWorkspaceRestore(result), /changed/u)
  await assert.rejects(readFile(fx.marker), /ENOENT/u)
})
