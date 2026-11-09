import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { test } from "node:test"
import { temporary } from "./fixtures.js"

const run = promisify(execFile)
const cli = (...args: string[]) => run(process.execPath, ["--import", "tsx", "src/git-state-cli.ts", ...args], { timeout: 15_000 })
test("Git state CLI rejects malformed flags before IO and bounds spec bytes/encoding/type", async t => {
  assert.match((await cli("--help")).stdout, /export.*--spec/)
  for (const args of [["unknown"], ["verify", "--spec", "absent", "--destination-parent", "/absent"], ["export", "--spec", "absent"],
    ["confirm", "--spec", "absent", "--destination-parent", "/absent", "--expected-package-digest", "invalid"]])
    await assert.rejects(cli(...args), (e: unknown) => (e as { code: number; stdout: string }).code === 64 && (e as { stdout: string }).stdout === "")
  const dir = await temporary(t), spec = join(dir, "spec.json")
  for (const bytes of [Buffer.from([0xff]), Buffer.alloc(2 * 1024 * 1024 + 1), Buffer.from("[]")]) {
    await writeFile(spec, bytes); await assert.rejects(cli("verify", "--spec", spec))
  }
  await writeFile(spec, JSON.stringify({ destinationParent: dir }))
  await assert.rejects(cli("verify", "--spec", spec), /explicit caller flags/)
  if (process.platform !== "win32") {
    const linked = join(dir, "linked.json"); await symlink(spec, linked)
    await assert.rejects(cli("verify", "--spec", linked), /file type/)
  }
})
