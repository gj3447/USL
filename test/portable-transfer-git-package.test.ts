import assert from "node:assert/strict"
import { watch, writeFileSync } from "node:fs"
import { cp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { exportGitStatePackage, verifyGitStatePackage } from "../src/addons/portable-transfer-git-package.js"
import { gitStateRevisionId, importGitWorktreeState } from "../src/addons/portable-transfer-git-state-restore.js"
import { dirtyPackageFixture } from "./git-state-package-fixture.js"
import { byteDigest, gitFixtureCommand as git } from "./clean-git-fixture.js"

const verification = (artifactPath: string, expectedPackageDigest: string) => ({ schema: "usl-git-state-package-verify/v1",
  artifactPath, expectedPackageDigest, allowedOwnerNamespace: "urn:example:owner", expectedRepositoryId: "repo", expectedWorktreeId: "main" })

for (const format of ["sha1", "sha256"] as const) test(`coordinated ${format} export restores staged/working/selected bytes after the dirty source is removed`, async t => {
  const f = await dirtyPackageFixture(t, format)
  const statusBefore = git(f.source, "status", "--porcelain"), indexBefore = await readFile(join(f.source, ".git/index"))
  const result = await exportGitStatePackage(f.request)
  assert.deepEqual(await readFile(join(f.source, ".git/index")), indexBefore)
  assert.equal(git(f.source, "status", "--porcelain"), statusBefore)
  assert.equal(JSON.stringify(result).includes(f.source), false)
  assert.deepEqual((await readdir(result.artifactPath)).sort(), ["history", "package.json", "state"])
  const copied = join(f.root, "transported")
  await cp(result.artifactPath, copied, { recursive: true })
  await rm(f.source, { recursive: true }); await rm(result.artifactPath, { recursive: true })
  const checked = await verifyGitStatePackage(verification(copied, result.packageDigest))
  assert.equal(checked.manifest.consistency, "NON_ATOMIC_RECHECKED")
  assert.equal(JSON.stringify(checked.state).includes("private unselected bytes"), false)
  const restored = await importGitWorktreeState({ schema: "usl-git-state-import/v1", bundlePath: checked.historyPath,
    expectedReceiptDigest: checked.manifest.history.receiptDigest, allowedOwnerNamespace: "urn:example:owner", expectedRepositoryId: "repo",
    destinationParent: f.output, destinationName: "restored", worktrees: [{ worktreeId: "main", path: "main", head: f.head, branch: "refs/heads/main",
      artifactPath: checked.statePath, expectedStateReceiptDigest: checked.manifest.state.receiptDigest }],
    files: [{ nativeId: "note", revisionId: gitStateRevisionId(checked.manifest.state.receiptDigest), representationId: "note-restored", worktreeId: "main", path: "note.txt", expectedByteDigest: byteDigest(Buffer.from("working\n")), expectedByteLength: 8 }] })
  const working = join(restored.destinationPath, "worktrees/main")
  assert.equal(await readFile(join(working, "note.txt"), "utf8"), "working\n")
  assert.equal(git(working, "show", ":note.txt"), "staged")
  assert.deepEqual(await readFile(join(working, "selected.bin")), Buffer.from([0, 255, 1]))
  assert.equal(restored.files[0]?.nativeId, "note")
  await assert.rejects(readFile(join(working, "unselected.txt")), { code: "ENOENT" })
})

test("coordinated export refuses stale refs and exceeded byte/time budgets without publishing partial packages", async t => {
  const f = await dirtyPackageFixture(t)
  for (const extra of [{ expectedRefs: { "refs/heads/main": "0".repeat(40) } }, { maxBundleBytes: 1 }, { maxStateBytes: 1 }, { maxCheckoutBytes: 1 }, { maxDurationMs: 1 }]) {
    await assert.rejects(exportGitStatePackage({ ...f.request, ...extra }))
    assert.deepEqual(await readdir(f.backup), [])
    assert.equal(await readFile(join(f.source, "note.txt"), "utf8"), "working\n")
  }
})

test("coordinated export rechecks working bytes across history construction", { skip: process.platform !== "linux" }, async t => {
  const f = await dirtyPackageFixture(t); let changed = false
  const observer = watch(f.backup, { recursive: true }, (_event, path) => {
    if (!changed && String(path).endsWith("capture.bundle")) { changed = true; writeFileSync(join(f.source, "note.txt"), "concurrent edit\n") }
  })
  t.after(() => observer.close())
  await assert.rejects(exportGitStatePackage(f.request), /source changed/)
  assert.equal(changed, true); assert.deepEqual(await readdir(f.backup), [])
})

for (const mutation of ["index", "HEAD", "ref"] as const) test(`coordinated export refuses ${mutation} changes during history construction`, { skip: process.platform !== "linux" }, async t => {
  const f = await dirtyPackageFixture(t)
  const other = git(f.source, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit-tree", `${f.head}^{tree}`, "-p", f.head, "-m", "other")
  git(f.source, "update-ref", "refs/heads/side", f.head)
  let changed = false
  const observer = watch(f.backup, { recursive: true }, (_event, path) => {
    if (!changed && String(path).endsWith("capture.bundle")) {
      changed = true
      if (mutation === "index") git(f.source, "add", "note.txt")
      else git(f.source, "update-ref", mutation === "HEAD" ? "refs/heads/main" : "refs/heads/side", other)
    }
  })
  t.after(() => observer.close())
  await assert.rejects(exportGitStatePackage({ ...f.request, expectedRefs: { ...f.request.expectedRefs, "refs/heads/side": f.head } }), /changed|pin/)
  assert.equal(changed, true); assert.deepEqual(await readdir(f.backup), [])
})

test("package verification rejects changed pins, owner identity, unselected entries and payload tampering", async t => {
  const f = await dirtyPackageFixture(t), exported = await exportGitStatePackage(f.request)
  const request = verification(exported.artifactPath, exported.packageDigest)
  for (const extra of [{ expectedPackageDigest: "sha256:" + "0".repeat(64) }, { allowedOwnerNamespace: "urn:wrong:owner" }, { expectedWorktreeId: "other" }, { maxObjects: 1 }, { maxUncompressedBytes: 1 }])
    await assert.rejects(verifyGitStatePackage({ ...request, ...extra }), /digest|mismatch|budget/)
  await writeFile(join(exported.artifactPath, "unexpected"), "extra")
  await assert.rejects(verifyGitStatePackage(request), /unexpected/)
  await rm(join(exported.artifactPath, "unexpected"))
  await writeFile(join(exported.historyPath, "repo.bundle"), "tampered")
  await assert.rejects(verifyGitStatePackage(request), /bytes|digest/)
})
