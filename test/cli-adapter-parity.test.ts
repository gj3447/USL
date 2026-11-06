import assert from "node:assert/strict"
import { test } from "node:test"
import { execFile } from "node:child_process"
import { writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { Either } from "effect"
import { adaptResourceGraph } from "../src/integrations/resource-graph.js"
import { federationIdentity } from "../src/integrations/federation.js"
import { composePlans, sourceFromPlan } from "../src/language/code.js"
import { temporary } from "./fixtures.js"

const cli = (args: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
  execFile(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ code: typeof error?.code === "number" ? error.code : error ? 1 : 0, stdout, stderr }))
})
const graph = {
  schema: "usl-resource-graph/v1", resources: ["a", "b", "c"].map(id => ({ id: `urn:resource:${id}`, types: ["urn:example:Document"], locator: `https://example.test/${id}` })),
  meanings: [{ id: "urn:meaning:relates", description: "relates" }],
  links: [["a", "b"], ["b", "c"]].map(([a, b]) => ({ id: `urn:link:${a}${b}`, meaning: "urn:meaning:relates", participants: [{ role: "left", resource: `urn:resource:${a}` }, { role: "right", resource: `urn:resource:${b}` }] })),
}

test("adapt traversal, native colon IDs, compact cache and stats agree with source context", async t => {
  const dir = await temporary(t), file = join(dir, "graph.json"), usl = join(dir, "source.usl")
  await writeFile(file, JSON.stringify(graph))
  const adapted = Either.getOrThrow(adaptResourceGraph(JSON.stringify(graph), { namespace: "parity" }))
  const normalized = Either.getOrThrow(composePlans("parity", [adapted.plan]))
  await writeFile(usl, Either.getOrThrow(sourceFromPlan(normalized)))
  const args = ["adapt", "--format", "resource-graph", "--graph", file, "--namespace", "parity", "--operation", "context", "--focus", "urn:resource:a", "--target", "urn:resource:c"]
  const source = ["context", "--source", usl, "--focus", adapted.identities.resources["urn:resource:a"]!, "--target", adapted.identities.resources["urn:resource:c"]!]
  for (const hops of ["0", "1", "2"]) {
    const flags = ["--max-hops", hops, "--max-links", "20", "--max-visits", "50", "--max-resources", "8"]
    const native = await cli([...args, ...flags]), authored = await cli([...source, ...flags])
    assert.equal(native.code, 0, native.stderr); assert.equal(authored.code, 0, authored.stderr)
    const a = JSON.parse(native.stdout).result, b = JSON.parse(authored.stdout)
    assert.deepEqual(a.target, b.target); assert.deepEqual(a.coverage, b.coverage)
    assert.deepEqual(a.resources, b.resources)
  }
  const routes = ["--via", "urn:link:ab:left:right", "--via", "urn:link:bc:left:right"]
  const full = await cli([...args, ...routes, "--compact", "--max-bytes", "60000", "--stats"])
  assert.equal(full.code, 0, full.stderr)
  const envelope = JSON.parse(full.stdout), context = envelope.result.context
  assert.equal(context.target.status, "FOUND"); assert.equal(context.mode, "FULL")
  assert.deepEqual(JSON.parse(full.stderr), envelope.result.stats)
  const unchanged = await cli([...args, ...routes, "--compact", "--max-bytes", "60000", "--known-context", context.contextDigest])
  assert.equal(JSON.parse(unchanged.stdout).result.context.mode, "UNCHANGED")
  const out = join(dir, "result.json")
  assert.equal((await cli([...args, "--out", out])).code, 0)
  assert.equal(JSON.parse(await readFile(out, "utf8")).result.target.status, "FOUND")
  const small = await cli([...args, "--compact", "--max-bytes", "1"])
  assert.equal(small.code, 64); assert.equal(small.stdout, "")
})

test("adapt invalid context flags fail before source reads and cannot widen policy", async () => {
  const args = ["adapt", "--graph", "absent.json", "--namespace", "bad", "--operation", "context", "--focus", "a"]
  for (const flags of [["--max-hops", "-1"], ["--max-visits", "9007199254740992"], ["--via", "urn:x:a:a"], ["--stats"], ["--compact", "--known-context", "bad"], ["--compact", "--max-bytes", "999999999"]]) {
    const result = await cli([...args, ...flags])
    assert.equal(result.code, 64, result.stderr); assert.doesNotMatch(result.stderr, /ENOENT/); assert.equal(result.stdout, "")
  }
  const observation = await cli(["adapt", "--graph", "absent.json", "--namespace", "bad", "--operation", "observe", "--max-hops", "1"])
  assert.equal(observation.code, 64); assert.doesNotMatch(observation.stderr, /ENOENT/)
})

test("context options preserve property graph and federation native identities", async t => {
  const dir = await temporary(t)
  const property = { nodes: ["a", "b"].map(uid => ({ uid, properties: { locator: `https://example.test/${uid}` } })), relations: [{ uid: "urn:edge:ab", from_uid: "a", to_uid: "b", type: "REFERS" }] }
  const federated = { schema: "usl-federation/v1", namespace: "parity", members: [{ id: "owner", format: "property-graph", source: JSON.stringify(property) }] }
  for (const [format, input, focus, target] of [
    ["property-graph", property, "a", "b"],
    ["federation", federated, federationIdentity("owner", "a"), federationIdentity("owner", "b")],
  ] as const) {
    const file = join(dir, `${format}.json`); await writeFile(file, JSON.stringify(input))
    const result = await cli(["adapt", "--format", format, "--graph", file, "--namespace", "parity", "--operation", "context", "--focus", focus, "--target", target, "--max-hops", "1", "--max-links", "8", "--max-visits", "20", "--compact", "--max-bytes", "60000"])
    assert.equal(result.code, 0, result.stderr)
    const value = JSON.parse(result.stdout)
    assert.equal(value.result.context.target.status, "FOUND")
    assert.equal(value.result.context.target.resource, value.identities.resources[target])
  }
})
