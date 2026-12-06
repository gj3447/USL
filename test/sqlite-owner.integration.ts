import assert from "node:assert/strict"
import { fork } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { temporary } from "./fixtures.js"
import { openCooperativeSnapshotOwner } from "../src/addons/portable-snapshot-owner.js"
import { exportPortableTransfer, portableTransferClosureDigest, PORTABLE_TRANSFER_EXPORT_SCHEMA } from "../src/addons/portable-transfer-export.js"
import { importPortableTransfer, PORTABLE_TRANSFER_IMPORT_SCHEMA } from "../src/addons/portable-transfer-import.js"

const digest = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex")

// With the optional disposable ext4 driver these barriers are outside the test volume.
const diskFixture = process.env.USL_SQLITE_DISK_FIXTURE
async function checkpoint(stage: "baseline" | "cut" | "remount") {
  if (!diskFixture) return
  await writeFile(join(diskFixture, "requests", stage), "", { flag: "wx" })
  const until = performance.now() + 20_000
  for (;;) {
    try { await stat(join(diskFixture, "acks", stage)); return } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    assert.ok(performance.now() < until, `ext4 driver did not finish ${stage}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

function checkLedger(db: DatabaseSync, committed: boolean) {
  assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok")
  assert.equal(db.prepare("SELECT revision FROM metadata").get()?.revision, committed ? 2 : 1)
  const rows = db.prepare("SELECT id, payload FROM entry ORDER BY id").all()
  assert.equal(rows.length, committed ? 65 : 1)
  rows.forEach((row, id) => {
    assert.equal(row.id, id)
    assert.deepEqual(Buffer.from(row.payload as Uint8Array), Buffer.alloc(4096, id))
  })
}

for (const boundary of ["before-commit", "after-commit"] as const) {
  test(`SQLite WAL and USL owner recover ${boundary}, then restore from a standalone backup`, { skip: process.platform !== "linux" }, async t => {
    const root = diskFixture ? await mkdtemp(join(diskFixture, "mount", "fixtures", "ledger-")) : await temporary(t)
    if (diskFixture) t.after(() => rm(root, { recursive: true, force: true }))
    const sourceRoot = join(root, "live"), frozen = join(root, "snapshot")
    const published = join(root, "published"), transport = join(root, "transport"), target = join(root, "target")
    for (const path of [sourceRoot, frozen, published, target]) await mkdir(path)
    const config = { sourceRoot, controlDirectory: join(root, "control"), ownerNamespace: "urn:example:sqlite-owner", resourceId: "ledger", initialRevision: "r1" }
    const configPath = join(root, "fixture.json"), dbPath = join(sourceRoot, "ledger.sqlite")
    await writeFile(configPath, JSON.stringify(config))
    const initial = new DatabaseSync(dbPath)
    try {
      assert.equal(initial.prepare("PRAGMA journal_mode=WAL").get()?.journal_mode, "wal")
      initial.exec("PRAGMA synchronous=FULL; CREATE TABLE metadata(revision INTEGER NOT NULL); INSERT INTO metadata VALUES(1); CREATE TABLE entry(id INTEGER PRIMARY KEY, payload BLOB NOT NULL)")
      initial.prepare("INSERT INTO entry VALUES(0, ?)").run(Buffer.alloc(4096))
    } finally { initial.close() }
    const owner = await openCooperativeSnapshotOwner(config), pin = (await owner.inspect()).pin
    await checkpoint("baseline")
    const child = fork(new URL("./helpers/sqlite-owner-writer.ts", import.meta.url), [configPath, boundary], {
      execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"],
    })
    const closed = once(child, "close")
    const timeout = setTimeout(() => child.kill("SIGKILL"), 10_000)
    try {
      const message = await Promise.race([once(child, "message").then(([stage]) => stage), closed.then(() => { throw new Error("writer exited before SQL boundary") })])
      assert.equal(message, boundary)
      clearTimeout(timeout)
      assert.ok((await stat(dbPath + "-wal")).size > 32, "the live WAL must contain frames")
      await assert.rejects(owner.acquire(pin, 500), /SNAPSHOT_BUSY/)
      await checkpoint("cut")
      assert.ok(child.kill("SIGKILL"))
      assert.deepEqual(await closed, [null, "SIGKILL"])
    } finally { clearTimeout(timeout); child.kill("SIGKILL"); await closed }
    await checkpoint("remount")

    // Reopen both stores after the crash. Only SQLite can tell whether its transaction committed.
    const restarted = await openCooperativeSnapshotOwner(config), uncertain = await restarted.inspect()
    assert.equal(uncertain.state, "WRITE_IN_PROGRESS")
    assert.deepEqual(uncertain.pin, pin)
    await assert.rejects(restarted.acquire(pin, 500), /write state/)
    const live = new DatabaseSync(dbPath)
    let bundle: Awaited<ReturnType<typeof exportPortableTransfer>>
    const committed = boundary === "after-commit"
    try {
      const recovered = await restarted.reconcile(pin, committed ? "urn:ledger:checked-r2" : "urn:ledger:checked-r1", async () => checkLedger(live, committed))
      assert.equal(recovered.generation, pin.generation + 1)
      await assert.rejects(restarted.acquire(pin, 500), /revision/)
      const lease = await restarted.acquire(recovered, 10_000)
      try {
        bundle = await restarted.run(lease, async () => {
          const file = "ledger.sqlite"
          await backup(live, join(frozen, file))
          const bytes = await readFile(join(frozen, file))
          const files = [{ nativeId: "ledger", revisionId: recovered.revision, representationId: "urn:ledger:backup",
            sourcePath: file, payloadPath: "payload/ledger.sqlite", expectedByteLength: bytes.length, expectedByteDigest: digest(bytes) }]
          return exportPortableTransfer({ schema: PORTABLE_TRANSFER_EXPORT_SCHEMA, sourceRoot: frozen, destinationParent: published,
            ownerNamespace: config.ownerNamespace, issuer: "urn:example:sqlite-backup", observedAt: new Date().toISOString(),
            owner: { snapshotId: recovered.revision, assertConsistent: () => restarted.assertValid(lease) },
            snapshotProfile: "OWNER_FROZEN", restoreProfile: "PINNED_FILES", files,
            expectedClosureDigest: portableTransferClosureDigest("PINNED_FILES", files, []) })
        })
      } finally { await restarted.release(lease) }
    } finally { live.close() }
    await cp(bundle.bundlePath, transport, { recursive: true })
    for (const path of [sourceRoot, frozen, published]) await rm(path, { recursive: true })
    const restored = await importPortableTransfer({ schema: PORTABLE_TRANSFER_IMPORT_SCHEMA, bundlePath: transport,
      destinationParent: target, destinationName: "restored", expectedReceiptDigest: bundle.receiptDigest, allowedOwnerNamespace: config.ownerNamespace })
    assert.deepEqual(restored.restored.map(r => [r.nativeId, r.revisionId, r.representationId]), [
      ["ledger", committed ? "urn:ledger:checked-r2" : "urn:ledger:checked-r1", "urn:ledger:backup"],
    ])
    const reopened = new DatabaseSync(join(restored.destinationPath, "ledger.sqlite"), { readOnly: true })
    try { checkLedger(reopened, committed) } finally { reopened.close() }
  })
}
