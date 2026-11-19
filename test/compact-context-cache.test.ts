import assert from "node:assert/strict"
import { test } from "node:test"
import { Either } from "effect"
import { createCompactContextCache } from "../src/addons/compact-context-cache.js"
import { compactAgentContext } from "../src/language/compact.js"
import { compileSource } from "../src/language/compiler.js"
import { digestJson } from "../src/language/digest.js"
import { agentContext } from "../src/language/navigation.js"

const plan = () => Either.getOrThrow(compileSource(`usl "0.1"; namespace "compact.cache";
resource a = "https://a.test"; resource b = "https://b.test";
meaning relates(from: url, to: url) = "a relates to b";
link relation = relates(from: a, to: b);`))
const query = { focus: "a", target: "b" }
const full = () => Either.getOrThrow(compactAgentContext(plan(), query, { maxBytes: 100_000 }))
const scope = { receiver: "receiver-a", session: "session-a", epoch: 1 }
const unchanged = (packet: ReturnType<typeof full>) => Either.getOrThrow(compactAgentContext(plan(), query, { maxBytes: 100_000, knownContextDigest: packet.contextDigest }))
const trusted = (packet: ReturnType<typeof full>) => ({ planDigest: Either.getOrThrow(agentContext(plan(), query)).planDigest, contextDigest: packet.contextDigest })

test("a receiver stores a validated FULL and accepts its scoped UNCHANGED packet", () => {
  const cache = createCompactContextCache(), first = full(), expected = trusted(first), stored = cache.receive(scope, first.text, expected)
  assert.equal(stored.status, "READY")
  assert.equal(cache.knownContextDigest(scope, expected.planDigest), first.contextDigest)
  const hit = cache.receive(scope, unchanged(first).text, expected)
  assert.equal(hit.status, "READY")
  if (hit.status === "READY") { assert.equal(hit.delivery, "CACHE"); assert.equal(hit.text, first.text); assert.equal(hit.descriptor.contextDigest, first.contextDigest) }
})

test("scope and epoch isolate the receiver cache; invalidate produces an explicit cache miss", () => {
  const cache = createCompactContextCache(), first = full(), expected = trusted(first), packet = unchanged(first)
  cache.receive(scope, first.text, expected)
  assert.equal(cache.receive({ ...scope, receiver: "receiver-b" }, packet.text, expected).status, "NEED_FULL")
  assert.equal(cache.receive({ ...scope, epoch: 2 }, packet.text, expected).status, "NEED_FULL")
  cache.invalidate(scope)
  assert.deepEqual(cache.receive(scope, packet.text, expected), { status: "NEED_FULL", reason: "CACHE_MISS" })
})

test("tampered, noncanonical, and copied packet values never create a cache entry", () => {
  const cache = createCompactContextCache(), first = full(), expected = trusted(first)
  const tampered = JSON.parse(first.text); tampered.links[0].meaning = "forged"
  assert.deepEqual(cache.accept(scope, `${JSON.stringify(tampered)}\n`, expected), { status: "NEED_FULL", reason: "INVALID_PACKET" })
  assert.deepEqual(cache.accept(scope, first.text.trim(), expected), { status: "NEED_FULL", reason: "INVALID_PACKET" })
  const result = cache.receive(scope, first.text, expected)
  assert.equal(result.status, "READY")
  if (result.status === "READY") {
    const copied = structuredClone(result.descriptor) as { bytes: number }
    copied.bytes = 1
    assert.notEqual(cache.stats().bytes, copied.bytes)
  }
})

test("entry and byte budgets evict old FULL contexts and make their UNCHANGED packet miss", () => {
  const first = full(), cache = createCompactContextCache({ maxEntries: 1, maxBytes: first.stats.deliveredBytes * 2 })
  const secondPlan = Either.getOrThrow(compileSource(`usl "0.1"; namespace "compact.cache.two"; resource a = "https://a.test"; resource b = "https://b.test"; meaning relates(from: url, to: url) = "changed"; link relation = relates(from: a, to: b);`))
  const second = Either.getOrThrow(compactAgentContext(secondPlan, query, { maxBytes: 100_000 }))
  cache.receive(scope, first.text, trusted(first)); cache.receive(scope, second.text, { planDigest: Either.getOrThrow(agentContext(secondPlan, query)).planDigest, contextDigest: second.contextDigest })
  assert.deepEqual(cache.receive(scope, unchanged(first).text, trusted(first)), { status: "NEED_FULL", reason: "CACHE_MISS" })
  assert.equal(cache.stats().entries, 1)
})

test("both host-trusted expected digests are required and forged interpretation fields fail closed", () => {
  const cache = createCompactContextCache(), first = full(), expected = trusted(first)
  assert.deepEqual(cache.receive(scope, first.text, { planDigest: expected.planDigest } as unknown as typeof expected), { status: "NEED_FULL", reason: "INVALID_PACKET" })
  assert.deepEqual(cache.receive(null as unknown as typeof scope, first.text, expected), { status: "NEED_FULL", reason: "INVALID_PACKET" })
  const forged = JSON.parse(first.text)
  forged.interpretation.semanticTruth = "TRUE"
  const { contextDigest: _old, ...withoutDigest } = forged
  forged.contextDigest = digestJson(withoutDigest)
  const forgedExpected = { planDigest: expected.planDigest, contextDigest: forged.contextDigest }
  assert.deepEqual(cache.accept(scope, `${JSON.stringify(forged)}\n`, forgedExpected), { status: "NEED_FULL", reason: "INVALID_PACKET" })
})
