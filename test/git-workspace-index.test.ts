import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { temporary } from "./fixtures.js"
import { decodeGitWorkspaceIndex, encodeGitWorkspaceIndex, type GitWorkspaceIndexEntry } from "../src/addons/git-workspace-index.js"

async function fixture(t: TestContext, format: "sha1" | "sha256" = "sha1") {
  const root = await temporary(t)
  const git = (args: readonly string[], input?: string) => execFileSync("git", ["-C", root, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    encoding: "utf8", ...(input === undefined ? {} : { input }), env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }, stdio: ["pipe", "pipe", "pipe"],
  })
  git(["init", "--template=", "--initial-branch=main", `--object-format=${format}`])
  await mkdir(join(root, "selected")); await mkdir(join(root, "omitted"))
  for (const name of ["selected/가🙂가.txt", "selected/가🙂나.txt", "omitted/a.txt"]) await writeFile(join(root, name), name)
  await chmod(join(root, "omitted/a.txt"), 0o700)
  git(["add", "."]); git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "base"])
  return { root, git, index: join(root, ".git/index") }
}
for (const format of ["sha1", "sha256"] as const) for (const version of [2, 3, 4]) test(`CP04 index: real ${format} v${version} entries survive canonical rebuilding with byte-ordered Unicode paths`, async t => {
  const fx = await fixture(t, format); fx.git(["update-index", `--index-version=${version}`])
  const before = fx.git(["ls-files", "--stage", "-z"]), raw = await readFile(fx.index), parsed = decodeGitWorkspaceIndex(raw, format)
  // Git may write v2 when v3 has no extended flags; both encodings are handled.
  assert.equal(parsed.entries.length, 3); assert.equal(parsed.split, false)
  const encoded = encodeGitWorkspaceIndex(parsed.entries, format, parsed.resolveUndo)
  assert.deepEqual(decodeGitWorkspaceIndex(encoded, format).entries, parsed.entries)
  assert.equal(encoded.subarray(12, 36).every(v => v === 0), true)
  await writeFile(fx.index, encoded)
  assert.equal(fx.git(["ls-files", "--stage", "-z"]), before)
})

test("CP04 index: skip-worktree, assume-valid and intent-to-add retain separate flags", async t => {
  const fx = await fixture(t)
  fx.git(["update-index", "--skip-worktree", "omitted/a.txt"]); fx.git(["update-index", "--assume-unchanged", "selected/가🙂가.txt"])
  await writeFile(join(fx.root, "new.txt"), "new bytes"); fx.git(["add", "-N", "new.txt"])
  const parsed = decodeGitWorkspaceIndex(await readFile(fx.index), "sha1")
  assert.equal(parsed.entries.find(e => e.path === "omitted/a.txt")?.skipWorktree, true)
  assert.equal(parsed.entries.find(e => e.path === "selected/가🙂가.txt")?.assumeValid, true)
  assert.equal(parsed.entries.find(e => e.path === "new.txt")?.intentToAdd, true)
  await writeFile(fx.index, encodeGitWorkspaceIndex(parsed.entries, "sha1"))
  assert.deepEqual(decodeGitWorkspaceIndex(await readFile(fx.index), "sha1").entries, parsed.entries)
  const debug = fx.git(["ls-files", "--debug"])
  assert.match(debug, /flags: 40004000/u); assert.match(debug, /flags: 20004000/u); assert.match(debug, /flags: 8000/u)
})

test("CP04 index: sparse directory entries retain their mandatory extension and logical tree reference", async t => {
  const fx = await fixture(t); fx.git(["sparse-checkout", "set", "--cone", "--sparse-index", "selected"])
  const parsed = decodeGitWorkspaceIndex(await readFile(fx.index), "sha1"), before = fx.git(["ls-files", "--sparse", "--stage", "-z"])
  assert.equal(parsed.sparse, true); assert.ok(parsed.entries.some(e => e.path === "omitted/" && e.mode === "040000" && e.skipWorktree))
  await writeFile(fx.index, encodeGitWorkspaceIndex(parsed.entries, "sha1"))
  assert.equal(fx.git(["ls-files", "--sparse", "--stage", "-z"]), before)
})

test("CP04 index: split-index references are identified without pretending replacement rows are a complete index", async t => {
  const fx = await fixture(t); fx.git(["update-index", "--split-index"])
  const parsed = decodeGitWorkspaceIndex(await readFile(fx.index), "sha1")
  assert.equal(parsed.split, true); assert.match(parsed.splitHash!, /^[a-f0-9]{40}$/u)
  const shared = await readFile(join(fx.root, ".git", "sharedindex." + parsed.splitHash))
  assert.equal(decodeGitWorkspaceIndex(shared, "sha1").entries.length, 3)
  fx.git(["update-index", "--no-split-index"])
  assert.equal(decodeGitWorkspaceIndex(await readFile(fx.index), "sha1").split, false)
})

test("CP04 index: conflict stages and resolved-conflict undo objects survive independent Git reads", async t => {
  const fx = await fixture(t), ids = ["base", "ours", "theirs"].map(value => fx.git(["hash-object", "-w", "--stdin"], value).trim()), path = "conflict.txt"
  fx.git(["update-index", "--index-info"], ids.map((id, i) => `100644 ${id} ${i + 1}\t${path}\n`).join(""))
  const conflicted = decodeGitWorkspaceIndex(await readFile(fx.index), "sha1")
  assert.deepEqual(conflicted.entries.filter(e => e.path === path).map(e => e.stage), [1, 2, 3])
  await writeFile(fx.index, encodeGitWorkspaceIndex(conflicted.entries, "sha1"))
  fx.git(["update-index", "--add", "--cacheinfo", "100644", ids[1]!, path])
  const resolved = decodeGitWorkspaceIndex(await readFile(fx.index), "sha1"), before = fx.git(["ls-files", "--resolve-undo", "-z"])
  assert.equal(resolved.resolveUndo.length, 1); assert.equal(resolved.resolveUndo[0]?.stages.length, 3)
  await writeFile(fx.index, encodeGitWorkspaceIndex(resolved.entries, "sha1", resolved.resolveUndo))
  assert.equal(fx.git(["ls-files", "--resolve-undo", "-z"]), before)
})

test("CP04 index: corruption, unknown required extensions, bad flags, duplicate stages and unsafe names are rejected", () => {
  const e: GitWorkspaceIndexEntry = { path: "file", mode: "100644", objectId: "a".repeat(40), stage: 0, assumeValid: false, skipWorktree: false, intentToAdd: false }
  const raw = encodeGitWorkspaceIndex([e], "sha1"), reseal = (body: Buffer) => Buffer.concat([body, createHash("sha1").update(body).digest()])
  const corrupt = Buffer.from(raw); corrupt[20] = 1; assert.throws(() => decodeGitWorkspaceIndex(corrupt, "sha1"), /checksum/u)
  assert.throws(() => decodeGitWorkspaceIndex(reseal(Buffer.concat([raw.subarray(0, -20), Buffer.from("oops\0\0\0\0")])), "sha1"), /unsupported.*extension/u)
  const invalidMode = Buffer.from(raw.subarray(0, -20)); invalidMode.writeUInt32BE(0, 36)
  assert.throws(() => decodeGitWorkspaceIndex(reseal(invalidMode), "sha1"))
  assert.throws(() => encodeGitWorkspaceIndex([e, e], "sha1"), /duplicate/u)
  assert.throws(() => encodeGitWorkspaceIndex([e, { ...e, stage: 1 }], "sha1"), /conflicting/u)
  for (const path of ["../escape", ".git/config", "/absolute"]) assert.throws(() => encodeGitWorkspaceIndex([{ ...e, path }], "sha1"))
  assert.throws(() => encodeGitWorkspaceIndex([e], "sha1", [{ path: "undo", stages: [{ stage: 1, mode: "100644", objectId: "a".repeat(41) }] }]))
  assert.throws(() => decodeGitWorkspaceIndex(raw, "sha1", 0), /budget/u)
})
