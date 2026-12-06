import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { chmod, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Effect, Either } from "effect"
import { adaptLean4Export, lean4ResourceGraph, leanDeclarationId, readLean4Export, type Lean4AdaptOptions } from "../src/integrations/lean4.js"
import { agentContext } from "../src/language/navigation.js"
import { planDigest, digestSource } from "../src/language/digest.js"
import { temporary } from "./fixtures.js"

const options: Lean4AdaptOptions = { namespace: "lean.test", source: { id: "proofs", locator: "file://fixture/Proof.lean" },
  bindings: [{ declaration: "Demo.theorem", description: "Formalization of the specification.",
    resource: { id: "spec", types: ["urn:example:Requirement"], locator: "kg://fixture/spec" } }] }
const source = (axioms: string[] = []) => JSON.stringify({ schema: "usl-lean4-export/v1", leanVersion: "4.33.1",
  declarations: [{ name: "Demo.theorem", kind: "theorem", type: "True", axioms, unsafe: false, partial: false }] })

test("Lean declarations connect to external resources without assuming correspondence is proved", () => {
  const graph = Either.getOrThrow(adaptLean4Export(source(), options))
  const name = graph.identities.resources[leanDeclarationId("proofs", "Demo.theorem")]!
  const result = Either.getOrThrow(agentContext(graph.plan, { focus: graph.identities.resources.spec!, target: name }))
  assert.equal(result.target?.status, "FOUND")
  assert.equal(result.interpretation.semanticTruth, "NOT_EVALUATED")
  assert.equal(graph.source.digest, digestSource(source()))
  assert.match(JSON.stringify(result.meanings), /Demo.theorem/)
})

test("sorry and custom axioms remain visible and change the meaning digest", () => {
  const raw = source(["sorryAx", "Demo.assumption"])
  const graph = Either.getOrThrow(lean4ResourceGraph(raw, options))
  const theorem = graph.resources.find(resource => resource.id === leanDeclarationId("proofs", "Demo.theorem"))!
  assert.equal(theorem.metadata?.proofStatus, "USES_SORRY")
  assert.deepEqual(theorem.metadata?.axioms, ["sorryAx", "Demo.assumption"])
  assert.notEqual(planDigest(Either.getOrThrow(adaptLean4Export(raw, options)).plan), planDigest(Either.getOrThrow(adaptLean4Export(source(), options)).plan))
})

test("unknown declarations, conflicting resources and malformed exports are refused", () => {
  assert.ok(Either.isLeft(adaptLean4Export(source(), { ...options, bindings: [{ ...options.bindings![0]!, declaration: "unknown" }] })))
  const duplicate = JSON.parse(source()); duplicate.declarations.push(duplicate.declarations[0])
  assert.ok(Either.isLeft(adaptLean4Export(JSON.stringify(duplicate), options)))
  const bad = JSON.parse(source()); bad.declarations[0].unsafe = "false"
  assert.ok(Either.isLeft(adaptLean4Export(JSON.stringify(bad), options)))
})

test("two declarations can bind the same external resource regardless of JSON object key order", () => {
  const snapshot = JSON.parse(source())
  snapshot.declarations.push({ ...snapshot.declarations[0], name: "Demo.second" })
  const first = { ...options.bindings![0]!, resource: { ...options.bindings![0]!.resource, metadata: { a: 1, b: 2 } } }
  const second = { ...first, declaration: "Demo.second", resource: { ...first.resource, metadata: { b: 2, a: 1 } } }
  const adapt = (binding: typeof second) => lean4ResourceGraph(JSON.stringify(snapshot), { ...options, bindings: [first, binding] })
  const graph = Either.getOrThrow(adapt(second))
  assert.equal(graph.resources.filter(resource => resource.id === "spec").length, 1)
  assert.equal(graph.links.filter(link => link.meaning === "lean:formalizes").length, 2)
  assert.ok(Either.isLeft(adapt({ ...second, resource: { ...second.resource, metadata: { b: 3, a: 1 } } })))
})

// A host-owned executable models Lake spawning Lean, without requiring Lean in
// the pre-build suite. Real elaboration remains in lean4.integration.ts.
const fakeLake = async (t: TestContext, body: string) => {
  const cwd = await temporary(t), lake = join(cwd, "lake.cjs"), file = join(cwd, "Proof.lean")
  await writeFile(file, "-- owner source\n")
  await writeFile(lake, `#!${process.execPath}\n${body}\n`)
  await chmod(lake, 0o700)
  return { cwd, lake, file }
}
const message = JSON.stringify({ severity: "information", data: `USL_LEAN4:${source()}` }) + "\n"
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const exited = async (pid: number) => {
  try {
    if (process.platform === "linux") {
      const stat = await readFile(`/proc/${pid}/stat`, "utf8")
      return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z ")
    }
    process.kill(pid, 0)
    return false
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ESRCH" || (process.platform === "linux" && code === "ENOENT")) return true
    throw error
  }
}

test("Lean runner preserves successful output, warnings, source pin and fixed arguments", { skip: process.platform === "win32" }, async t => {
  const fixture = await fakeLake(t, `
    require('node:assert/strict').deepEqual(process.argv.slice(2, 6), ['env', 'lean', '--threads=1', '--json']);
    process.stdout.write(JSON.stringify({severity:'warning',data:'owner warning'})+'\\n');
    process.stdout.write(${JSON.stringify(message)});
  `)
  const value = JSON.parse(await Effect.runPromise(readLean4Export(fixture)))
  assert.deepEqual(value.declarations, JSON.parse(source()).declarations)
  assert.equal(value.check.sourceDigest, digestSource("-- owner source\n"))
  assert.deepEqual(value.check.warnings, ["owner warning"])
})

test("Lean source pins preserve a UTF-8 BOM and refuse invalid source encoding", { skip: process.platform === "win32" }, async t => {
  const fixture = await fakeLake(t, `process.stdout.write(${JSON.stringify(message)})`)
  const text = "\uFEFF-- 정리\n"
  await writeFile(fixture.file, text)
  const value = JSON.parse(await Effect.runPromise(readLean4Export(fixture)))
  assert.equal(value.check.sourceDigest, digestSource(text))
  await writeFile(fixture.file, Buffer.from([45, 45, 32, 255, 10]))
  await assert.rejects(Effect.runPromise(readLean4Export(fixture)), /UTF-8/)
})

test("Lean runner rejects nonzero output, malformed UTF-8 and combined output overflow", { skip: process.platform === "win32" }, async t => {
  for (const [body, maxOutputBytes] of [
    [`process.stdout.write(${JSON.stringify(message)}); process.exitCode = 7`, 2048],
    [`process.stdout.write(Buffer.concat([Buffer.from('{"severity":"warning","data":"'), Buffer.from([0xff]), Buffer.from(${JSON.stringify('"}\n' + message)})]))`, 2048],
    [`process.stdout.write(${JSON.stringify(message)}); process.stderr.write('x'.repeat(${Buffer.byteLength(message)}))`, Buffer.byteLength(message) + 1],
  ] as const) {
    const fixture = await fakeLake(t, body)
    await assert.rejects(Effect.runPromise(readLean4Export({ ...fixture, maxOutputBytes })))
  }
})

for (const mode of ["timeout", "abort"] as const) {
  test(`Lean runner ${mode} terminates the elaborator descendant`, { skip: process.platform === "win32" }, async t => {
    const fixture = await fakeLake(t, `
      const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {stdio:'ignore'});
      require('node:fs').writeFileSync('child.pid', String(child.pid));
      setInterval(()=>{},1000);
    `)
    const controller = new AbortController()
    const pending = Effect.runPromise(readLean4Export({ ...fixture, timeoutMs: 2000 }), { signal: controller.signal })
    // Attach rejection handling immediately, including an early startup failure.
    const outcome = pending.then(() => "accepted", error => String(error))
    let pid: number | undefined
    try {
      const deadline = Date.now() + 1500
      while (Date.now() < deadline) {
        const value = await readFile(join(fixture.cwd, "child.pid"), "utf8").catch(() => "")
        if (value) { pid = Number(value); break }
        await pause(10)
      }
      assert.ok(pid !== undefined, "launcher must spawn the elaborator before termination")
      assert.equal(await exited(pid), false, "the elaborator must be live before cancellation or timeout")
      if (mode === "abort") controller.abort()
      assert.notEqual(await outcome, "accepted")
      const deadlineExit = Date.now() + 1000
      while (!await exited(pid)) {
        assert.ok(Date.now() < deadlineExit, "elaborator must not survive its cancelled/timed-out launcher")
        await pause(10)
      }
      pid = undefined
    } finally {
      controller.abort()
      if (pid !== undefined) { try { process.kill(pid, "SIGKILL") } catch { /* already exited */ } }
      await outcome
    }
  })
}
