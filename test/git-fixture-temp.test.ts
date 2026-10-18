import assert from "node:assert/strict"
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { gitFixtureParent, gitFixtureTemporary } from "./helpers/git-fixture-temp.js"

test("Git fixture memory scratch requires an exact private non-symlink root", async t => {
  const root = await mkdtemp(join(tmpdir(), "usl-git-fixture-parent-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  await chmod(root, 0o700)
  assert.equal(await gitFixtureParent(root), root)
  assert.equal(await gitFixtureParent(""), await realpath(tmpdir()))
  const link = join(root, "link")
  await symlink(root, link)
  await assert.rejects(gitFixtureParent(link), /canonical|symlink/)
  const shared = join(root, "shared")
  await mkdir(shared, { mode: 0o700 })
  await chmod(shared, 0o755)
  await assert.rejects(gitFixtureParent(shared), /owned by this uid and mode 0700/)
  await assert.rejects(gitFixtureParent("relative"), /absolute canonical/)
})

test("Git fixture child is private and registered for cleanup", async t => {
  const parent = await mkdtemp(join(tmpdir(), "usl-git-fixture-cleanup-"))
  t.after(() => rm(parent, { recursive: true, force: true }))
  await chmod(parent, 0o700)
  const callbacks: Array<NonNullable<Parameters<TestContext["after"]>[0]>> = []
  const registrar: Pick<TestContext, "after"> = { after: callback => { if (callback !== undefined) callbacks.push(callback) } }
  const child = await gitFixtureTemporary(registrar, parent)
  const metadata = await lstat(child)
  assert.equal(metadata.uid, process.getuid?.())
  assert.equal(metadata.mode & 0o777, 0o700)
  for (const callback of callbacks) await callback({} as TestContext, () => {})
  await assert.rejects(lstat(child))
})
