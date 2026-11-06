import assert from "node:assert/strict"
import { test } from "node:test"
import { spawn } from "node:child_process"
import { writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { readStdinSource, MAX_CORE_SOURCE_BYTES } from "../src/cli-io.js"
import { temporary } from "./fixtures.js"

const source = 'usl "0.1"; namespace "stdin.test"; resource a = "https://example.test/a"; meaning item(value: url) = "한글 é"; link one = item(value: a);'
const cli = (args: string[], input?: Uint8Array, keepOpen = false) => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { stdio: "pipe", timeout: 15_000 })
  let stdout = "", stderr = ""
  child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk })
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk })
  child.once("error", reject)
  child.stdin.on("error", error => { if ((error as NodeJS.ErrnoException).code !== "EPIPE") reject(error) })
  child.once("close", code => resolve({ code, stdout, stderr }))
  if (!keepOpen) child.stdin.end(input)
})

test("pure CLI file and stdin preserve source semantics and output", async t => {
  const dir = await temporary(t), file = join(dir, "input.usl")
  await writeFile(file, source)
  for (const [cmd, ...flags] of [["check"], ["compile"], ["context", "--focus", "a", "--compact"]]) {
    assert.ok(cmd)
    const fromFile = await cli([cmd, "--source", file, ...flags])
    const stdin = await cli([cmd, "--source", "-", ...flags], Buffer.from(source))
    assert.equal(stdin.code, 0, stdin.stderr); assert.equal(stdin.stderr, "")
    assert.deepEqual(JSON.parse(stdin.stdout), JSON.parse(fromFile.stdout))
  }
  const out = join(dir, "plan.json")
  assert.equal((await cli(["compile", "--source", "-", "--out", out], Buffer.from(source))).code, 0)
  assert.equal(JSON.parse(await readFile(out, "utf8")).namespace, "stdin.test")
})

test("stdin rejects oversize, invalid UTF-8 and missing EOF without outputs", async t => {
  const dir = await temporary(t), out = join(dir, "out.json")
  const exact = Buffer.from(source + " ".repeat(MAX_CORE_SOURCE_BYTES - Buffer.byteLength(source)))
  assert.equal((await cli(["check", "--source", "-"], exact)).code, 0)
  for (const input of [Buffer.concat([exact, Buffer.from(" ")]), Buffer.concat([Buffer.from(source), Buffer.from([0xff])]), Buffer.alloc(0)]) {
    const result = await cli(["compile", "--source", "-", "--out", out], input)
    assert.equal(result.code, 1, result.stderr); assert.equal(result.stdout, ""); assert.match(result.stderr, /<stdin>/)
    await assert.rejects(readFile(out), { code: "ENOENT" })
  }
  const timeout = await cli(["check", "--source", "-", "--stdin-timeout-ms", "30"], undefined, true)
  assert.equal(timeout.code, 1); assert.match(timeout.stderr, /deadline/)
})

test("stdin flags cannot authorize observe/project or malformed context options", async () => {
  for (const args of [
    ["observe", "--source", "-"], ["project", "--source", "-"],
    ["check", "--source", "-", "--stdin-timeout-ms", "0"],
    ["check", "--source", "absent.usl", "--stdin-timeout-ms", "10"],
    ["context", "--source", "-", "--focus", "a", "--max-hops", "-1"],
  ]) {
    const result = await cli(args, undefined, true)
    assert.equal(result.code, 64, result.stderr); assert.equal(result.stdout, "")
  }
})

test("stdin reader preserves split multibyte bytes and releases stalled/error streams", async () => {
  const stream = new PassThrough(), value = Buffer.from("한é")
  const result = readStdinSource(stream, 1000, value.length)
  for (const byte of value) stream.write(Buffer.from([byte]))
  stream.end(); assert.equal(await result, "한é"); assert.equal(stream.destroyed, true)
  const stalled = new PassThrough()
  await assert.rejects(readStdinSource(stalled, 10), /deadline/)
  assert.equal(stalled.destroyed, true); assert.equal(stalled.listenerCount("data"), 0)
  const failed = new PassThrough(), failure = readStdinSource(failed, 1000)
  failed.destroy(new Error("input failure"))
  await assert.rejects(failure, /input failure/)
})

test("pure file input shares UTF-8 and byte bounds while preserving output aliases", async t => {
  const dir = await temporary(t), file = join(dir, "source.usl")
  for (const input of [Buffer.concat([Buffer.from(source), Buffer.from([0xff])]), Buffer.from(source + " ".repeat(MAX_CORE_SOURCE_BYTES))]) {
    await writeFile(file, input)
    const result = await cli(["compile", "--source", file])
    assert.equal(result.code, 1); assert.equal(result.stdout, "")
  }
  await writeFile(file, source)
  const collision = await cli(["compile", "--source", file, "--out", file])
  assert.equal(collision.code, 64); assert.equal(await readFile(file, "utf8"), source)
})
