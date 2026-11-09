import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { openCooperativeSnapshotOwner } from "../src/addons/portable-snapshot-owner.js"
import { temporary } from "./fixtures.js"
import { runCliProcess } from "../src/cli-process.js"

async function fixture(t: TestContext) {
  const root = await temporary(t), sourceRoot = join(root, "source"), controlDirectory = join(root, "owner")
  await mkdir(sourceRoot); await writeFile(join(sourceRoot, "data.txt"), "first")
  const options = { sourceRoot, controlDirectory, ownerNamespace: "urn:owner:test", resourceId: "source", initialRevision: "r1" }
  return { root, sourceRoot, options, owner: await openCooperativeSnapshotOwner(options) }
}

test("owner snapshot lock excludes real cooperative writers and pins revision/generation", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), other = await openCooperativeSnapshotOwner(f.options), pin = (await f.owner.inspect()).pin
  const lease = await f.owner.acquire(pin, 5000); let writes = 0
  try {
    await f.owner.assertValid(lease)
    await assert.rejects(other.mutate(pin, "r2", async () => { writes++ }), /SNAPSHOT_BUSY/)
    await assert.rejects(f.owner.assertValid(structuredClone(lease)), /unknown/)
    assert.equal(writes, 0)
  } finally { await f.owner.release(lease) }
  const next = await other.mutate(pin, "r2", async () => { writes++; await writeFile(join(f.sourceRoot, "data.txt"), "second") })
  assert.equal(next.generation, pin.generation + 1)
  await assert.rejects(f.owner.acquire(pin, 1000), /revision/)
  assert.equal(await readFile(join(f.sourceRoot, "data.txt"), "utf8"), "second")
})

test("expired snapshot lease cannot assert consistency and does not open a concurrent writer window", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), pin = (await f.owner.inspect()).pin, lease = await f.owner.acquire(pin, 5000)
  const now = Date.now()
  t.mock.method(Date, "now", () => now + 10_000)
  await assert.rejects(f.owner.assertValid(lease), /expired/)
  await assert.rejects(f.owner.mutate(pin, "r2", async () => {}), /SNAPSHOT_BUSY/)
  t.mock.restoreAll(); await f.owner.release(lease)
})

test("failed owner write stays indeterminate until explicit reconciliation", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), pin = (await f.owner.inspect()).pin; let calls = 0
  await assert.rejects(f.owner.mutate(pin, "r2", async () => { calls++; await writeFile(join(f.sourceRoot, "data.txt"), "partial"); throw new Error("after write") }), /after write/)
  assert.equal((await f.owner.inspect()).state, "WRITE_IN_PROGRESS")
  await assert.rejects(f.owner.acquire(pin, 1000), /write state/)
  await assert.rejects(f.owner.mutate(pin, "r2", async () => { calls++ }), /precondition/)
  const recovered = await f.owner.reconcile(pin, "r3", async () => { assert.equal(await readFile(join(f.sourceRoot, "data.txt"), "utf8"), "partial") })
  assert.equal(calls, 1); assert.equal(recovered.revision, "r3")
})

test("owner snapshot assertion rejects a regressed clock instead of extending the lease", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), lease = await f.owner.acquire((await f.owner.inspect()).pin, 5000), now = Date.now()
  t.mock.method(Date, "now", () => now - 10_000)
  try { await assert.rejects(f.owner.assertValid(lease), /clock regressed/) }
  finally { t.mock.restoreAll(); await f.owner.release(lease) }
})

test("owner scope rejects release while in use and a late subprocess cannot inherit a recycled descriptor", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), lease = await f.owner.acquire((await f.owner.inspect()).pin, 5000)
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  let late!: Promise<unknown>
  await f.owner.run(lease, async () => {
    await assert.rejects(f.owner.release(lease), /still in use/)
    late = gate.then(() => runCliProcess({ executable: process.execPath, args: ["-e", "process.exit(0)"], cwd: f.root,
      env: {}, input: "", timeoutMs: 1000, maxOutputBytes: 128 }))
  })
  await f.owner.release(lease)
  const rejected = assert.rejects(late, /lifetime lock is closed/); resume(); await rejected
})

for (const mode of ["lease", "write"]) test(`kernel releases ${mode} lock after actual SIGKILL, with durable write state retained`, { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), spec = join(f.root, "owner.json"), pin = (await f.owner.inspect()).pin
  await writeFile(spec, JSON.stringify(f.options))
  const child = spawn(process.execPath, ["--import", "tsx", "test/helpers/snapshot-owner-worker.ts", spec, mode], { stdio: ["ignore", "ignore", "pipe", "ipc"] })
  let stderr = ""; child.stderr?.on("data", bytes => { stderr += String(bytes) })
  const closed = once(child, "close")
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000)
  try {
    const message = await Promise.race([once(child, "message").then(([value]) => value), closed.then(() => { throw new Error(stderr || "worker exited before lock") })])
    assert.equal(message, "ready")
    await assert.rejects(f.owner.acquire(pin, 1000), /SNAPSHOT_BUSY/)
    child.kill("SIGKILL"); await closed
    if (mode === "write") {
      assert.equal((await f.owner.inspect()).state, "WRITE_IN_PROGRESS")
      await assert.rejects(f.owner.acquire(pin, 1000), /write state/)
      await f.owner.reconcile(pin, "recovered", async () => {})
    }
    const lease = await f.owner.acquire((await f.owner.inspect()).pin, 1000)
    await f.owner.assertValid(lease); await f.owner.release(lease)
  } finally { clearTimeout(timer); child.kill("SIGKILL"); await closed }
})
