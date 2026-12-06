import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { openCooperativeSnapshotOwner } from "../../src/addons/portable-snapshot-owner.js"

// The parent owns the disposable fixture and kills this process at the selected SQL boundary.
const [configPath, boundary] = process.argv.slice(2)
if (!process.send || !configPath || !["before-commit", "after-commit"].includes(boundary ?? "")) throw new Error("expected fixture IPC")
const config = JSON.parse(await readFile(configPath, "utf8"))
const owner = await openCooperativeSnapshotOwner(config)
await owner.mutate((await owner.inspect()).pin, "r2", async () => {
  const db = new DatabaseSync(join(config.sourceRoot, "ledger.sqlite"))
  db.exec("PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=0; PRAGMA cache_size=8; BEGIN IMMEDIATE")
  assert.equal(db.prepare("PRAGMA journal_mode").get()?.journal_mode, "wal")
  assert.equal(db.prepare("PRAGMA synchronous").get()?.synchronous, 2)
  const insert = db.prepare("INSERT INTO entry VALUES (?, ?)")
  for (let id = 1; id <= 64; id++) insert.run(id, Buffer.alloc(4096, id))
  db.exec("UPDATE metadata SET revision = 2")
  if (boundary === "after-commit") db.exec("COMMIT")
  process.send!(boundary)
  await new Promise<void>(() => setInterval(() => {}, 1000))
})
