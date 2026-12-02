import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { Either } from "effect"
import { compactAgentContext, compactIndexedAgentContext, compileSource, createCompactContextCache,
  expandIndexedCompactContext, indexedCompactContextSchema, planDigest, type FullCompactContext } from "../src/index.js"

const structured = '{"123":"~0","~2":"~~literal","__proto__":"data property","revision":"a1","text":"한글 🙂"}'
const plain = '{ "revision":"a1" }'
const source = `usl "0.1"; namespace "indexed.context";
resource first_resource_with_a_long_name = "file://host/first-resource-with-a-long-name";
resource second_resource_with_a_long_name = "file://host/second-resource-with-a-long-name";
resource context_resource = "file://host/context";
meaning implemented_by_with_a_long_name(source: filesystem, test: filesystem, evidence: filesystem) = ${JSON.stringify(structured)};
meaning described_by_with_a_long_name(resource: filesystem) = ${JSON.stringify(plain)};
link implementation_and_test_with_a_long_name = implemented_by_with_a_long_name(source: first_resource_with_a_long_name, test: second_resource_with_a_long_name, evidence: context_resource);
link description_of_test_with_a_long_name = described_by_with_a_long_name(resource: second_resource_with_a_long_name);`
const plan = Either.getOrThrow(compileSource(source))
const query = { focus: "first_resource_with_a_long_name", target: "second_resource_with_a_long_name", routes: [
  { meaning: "implemented_by_with_a_long_name", enter: "source", exit: "test" },
] }
const legacy = () => Either.getOrThrow(compactAgentContext(plan, query))
const indexed = () => Either.getOrThrow(compactIndexedAgentContext(plan, query))

test("application declaration carries its scope, evidence roles and Git versions through delivery", () => {
  const text = readFileSync(new URL("../examples/indexed-context-application.usl", import.meta.url), "utf8")
  const application = Either.getOrThrowWith(compileSource(text), error => error)
  const applicationQuery = { focus: "scenario", target: "receiver", maxHops: 1,
    routes: [{ meaning: "indexed_delivery", enter: "scenario", exit: "receiver" }] }
  const original = Either.getOrThrow(compactAgentContext(application, applicationQuery))
  const packet = Either.getOrThrow(compactIndexedAgentContext(application, applicationQuery))
  const expanded = expandIndexedCompactContext(packet.text)
  assert.equal(expanded, original.text)
  const context = JSON.parse(expanded) as FullCompactContext
  assert.deepEqual(context.target, { resource: "receiver", status: "FOUND" })
  assert.deepEqual(Object.fromEntries(context.links[0]!.participants.map(p => [p.role, p.resource])), {
    scenario: "scenario", sender: "sender", receiver: "receiver", benchmark: "benchmark",
  })
  const contract = context.meanings[0]?.contract
  assert.ok(contract)
  assert.match(contract.scope, /요구사항 추적 네 사례/)
  assert.deepEqual(contract.checks.map(check => [check.name, check.evidenceRoles]), [
    ["packet_budget", ["scenario", "sender", "benchmark"]],
    ["exact_restore", ["sender", "receiver"]],
    ["roles_and_revision", ["scenario", "benchmark"]],
  ])
  assert.equal(context.resources.length, 4)
  for (const { locator } of context.resources) {
    assert.ok(locator.kind === "git_repo")
    assert.match(locator.commit ?? "", /^[a-f0-9]{40}$/)
  }
  const invalid = compileSource(text.replace("exact_restore(sender, receiver)", "exact_restore(sender, missing_role)"))
  assert.ok(Either.isLeft(invalid) && /unknown evidence role missing_role/.test(invalid.left.detail))
})

test("indexed FULL recovers the exact v1 packet including descriptions, roles and Unicode", () => {
  const v1 = legacy(), packet = indexed()
  assert.equal(JSON.parse(packet.text).schema, indexedCompactContextSchema)
  assert.equal(expandIndexedCompactContext(packet.text), v1.text)
  assert.equal(packet.contextDigest, v1.contextDigest)
  assert.equal(packet.stats.deliveredBytes, Buffer.byteLength(packet.text))
  assert.equal(packet.stats.baselineBytes, v1.stats.baselineBytes)
  assert.equal(packet.text, indexed().text)
})

test("sender and decoder enforce their byte budgets independently", () => {
  const packet = indexed(), expandedBytes = Buffer.byteLength(legacy().text)
  assert.ok(Either.isRight(compactIndexedAgentContext(plan, query, { maxBytes: packet.stats.deliveredBytes })))
  const small = compactIndexedAgentContext(plan, query, { maxBytes: packet.stats.deliveredBytes - 1 })
  assert.ok(Either.isLeft(small) && small.left.reason === "BUDGET_EXCEEDED")
  assert.equal(expandIndexedCompactContext(packet.text, expandedBytes), legacy().text)
  assert.throws(() => expandIndexedCompactContext(packet.text, expandedBytes - 1), /byte limit/)
  const bad = compactIndexedAgentContext(plan, query, { maxBytes: -1 })
  assert.ok(Either.isLeft(bad) && bad.left.reason === "INVALID_OPTIONS")
})

test("decoder rejects invalid references, aliases to the same object key, and altered logical content", () => {
  const packet = () => JSON.parse(indexed().text)
  const decode = (value: ReturnType<typeof packet>) => expandIndexedCompactContext(JSON.stringify(value) + "\n")
  const outOfRange = packet()
  outOfRange.body.focus = "~999999"
  assert.throws(() => decode(outOfRange), /reference/)
  const duplicate = packet()
  duplicate.body["~" + duplicate.strings.length] = duplicate.body.focus
  duplicate.strings.push("focus")
  assert.throws(() => decode(duplicate), /duplicate indexed context key/)
  const changed = packet()
  changed.body.focus = "changed"
  assert.throws(() => decode(changed), /digest mismatch/)
  const amplified = packet()
  amplified.body.resources = Array(100).fill("~" + amplified.strings.length)
  amplified.strings.push("x".repeat(200))
  assert.throws(() => expandIndexedCompactContext(JSON.stringify(amplified) + "\n", 4096), /byte limit/)
})

test("receiver verifies indexed FULL, shares its digest with UNCHANGED and charges expanded bytes", () => {
  const scope = { receiver: "reviewer", session: "trace", epoch: 1 }
  const packet = indexed(), expected = { planDigest: planDigest(plan), contextDigest: packet.contextDigest }
  const cache = createCompactContextCache({ maxBytes: Buffer.byteLength(legacy().text) })
  assert.deepEqual(cache.accept(scope, packet.text, { ...expected, contextDigest: "sha256:" + "0".repeat(64) }), {
    status: "NEED_FULL", reason: "INVALID_PACKET",
  })
  const received = cache.receive(scope, packet.text, expected)
  assert.ok(received.status === "READY" && received.delivery === "FULL")
  assert.equal(received.text, legacy().text)
  assert.equal(cache.stats().bytes, Buffer.byteLength(received.text))
  const cached = Either.getOrThrow(compactIndexedAgentContext(plan, query, { knownContextDigest: packet.contextDigest }))
  assert.equal(cached.mode, "UNCHANGED")
  assert.equal(JSON.parse(cached.text).schema, "usl-agent-context-compact/v1")
  const reused = cache.receive(scope, cached.text, expected)
  assert.ok(reused.status === "READY" && reused.delivery === "CACHE" && reused.text === legacy().text)
  assert.deepEqual(cache.receive({ ...scope, epoch: 2 }, cached.text, expected), { status: "NEED_FULL", reason: "CACHE_MISS" })
  const tooSmall = createCompactContextCache({ maxBytes: Buffer.byteLength(legacy().text) - 1 })
  assert.deepEqual(tooSmall.receive(scope, packet.text, expected), { status: "NEED_FULL", reason: "INVALID_PACKET" })
  assert.equal(tooSmall.stats().entries, 0)
})
