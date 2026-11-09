import assert from "node:assert/strict"
import { test } from "node:test"
import { setImmediate as tick, setTimeout as delay } from "node:timers/promises"
import { contractDigest } from "../src/contract-core.js"
import { createFragmentAnchor, createFragmentResolver, createFragmentResolverPolicy, fragmentByteDigest, parseFragmentAnchor,
  type FragmentReadContext, type FragmentReader, type FragmentSourcePin } from "../src/addons/fragment-bindings.js"

const owner = "urn:test:fragment-owner", scope = contractDigest("registered fragment scope"), at = Date.parse("2026-11-09T00:00:00.000Z")
function pin(text: string | Buffer, revision: string, sourceId = "urn:test:document", representationId = "urn:test:plain-source"): FragmentSourcePin {
  const bytes = typeof text === "string" ? Buffer.from(text) : text
  return { ownerNamespace: owner, sourceId, revisionId: `urn:test:revision:${revision}`, representationId, mediaType: "text/plain", byteDigest: fragmentByteDigest(bytes), byteLength: bytes.length }
}
const descriptor = { id: "urn:test:reader", ownerNamespace: owner, digest: contractDigest("private reader registration") }
function fixture(options: { original?: string; needle?: string; candidates?: string[]; context?: number; policy?: Record<string, unknown> } = {}) {
  const original = options.original ?? "intro before target after outro", needle = options.needle ?? "target", start = Array.from(original.slice(0, original.indexOf(needle))).length
  const anchor = createFragmentAnchor({ schema: "usl-fragment-anchor-input/v1", id: "urn:test:fragment", source: pin(original, "original"),
    position: { type: "TextPositionSelector", start, end: start + Array.from(needle).length }, provenance: ["urn:test:original-note"], contextCodePoints: options.context ?? 0 }, Buffer.from(original))
  const sourceEntries = [{ key: "urn:test:origin", pin: anchor.origin.source }, ...(options.candidates ?? ["new heading " + original]).map((text, i) => ({ key: `urn:test:candidate:${i}`, pin: pin(text, `candidate-${i}`) }))]
  const values = new Map(sourceEntries.map((source, i) => [source.key, { source: source.pin, bytes: Buffer.from(i === 0 ? original : (options.candidates ?? ["new heading " + original])[i - 1]!) }]))
  const calls: FragmentReadContext[] = [], clock = { wall: at, mono: 0 }
  let implementation: FragmentReader["readSource"] | undefined
  const reader: FragmentReader = { descriptor, readSource: async (context, signal) => { calls.push(context); return implementation ? implementation(context, signal) : values.get(context.source.key) ?? null } }
  const policy = createFragmentResolverPolicy({ schema: "usl-fragment-resolver-policy/v1", id: "urn:test:fragment-policy", version: 1, ownerNamespace: owner, scopeDigest: scope,
    reader: descriptor, validFrom: new Date(at).toISOString(), validUntil: new Date(at + 60_000).toISOString(), sources: sourceEntries,
    anchors: [{ id: anchor.id, digest: anchor.digest, originKey: sourceEntries[0]!.key }], ...options.policy })
  const resolver = createFragmentResolver(policy, reader, { wallNow: () => clock.wall, monotonicNow: () => clock.mono })
  const request = (id = "search", extra: Record<string, unknown> = {}) => ({ schema: "usl-fragment-search/v1", id: `urn:test:${id}`, policyDigest: policy.digest,
    scopeDigest: scope, expectedAnchorDigest: anchor.digest, sourceKeys: sourceEntries.slice(1).map(s => s.key), ...extra })
  return { anchor, policy, resolver, reader, calls, clock, request, values, sourceEntries, use: (read: FragmentReader["readSource"]) => { implementation = read } }
}

test("CP08: insertion and deletion outside the quote preserve fragment identity and original provenance", async () => {
  const original = "intro before target after outro", fx = fixture({ original, context: 6, candidates: ["heading " + original, original.slice(6)] }), before = JSON.stringify(fx.anchor)
  for (const index of [0, 1]) {
    const result = await fx.resolver.search(fx.anchor, fx.request(`change-${index}`, { sourceKeys: [fx.sourceEntries[index + 1]!.key] }))
    assert.equal(result.status, "MATCHED", JSON.stringify(result)); assert.equal(result.complete, true)
    assert.equal(result.candidates[0]?.fragmentId, fx.anchor.id); assert.equal(result.candidates[0]?.originAnchorDigest, fx.anchor.digest)
    const read = await fx.resolver.readMatch(result, result.candidates[0]!.id)
    assert.equal(read.status, "READ"); if (read.status === "READ") { assert.equal(read.text, "target"); assert.equal(read.identity, "NOT_ASSERTED_BY_MATCH") }
  }
  assert.equal(JSON.stringify(fx.anchor), before); assert.ok(Object.isFrozen(fx.anchor.origin.source)); assert.deepEqual(fx.anchor.provenance, ["urn:test:original-note"])
})

test("CP08: absent exact text is MISSING, overlapping matches are AMBIGUOUS and no old position breaks the tie", async () => {
  const missing = fixture({ candidates: ["target was removed".replace("target", "quote")] })
  assert.equal((await missing.resolver.search(missing.anchor, missing.request())).status, "MISSING")
  const overlapping = fixture({ original: "aba", needle: "aba", candidates: ["ababa"] }), result = await overlapping.resolver.search(overlapping.anchor, overlapping.request())
  assert.equal(result.status, "AMBIGUOUS"); assert.deepEqual(result.candidates.map(c => [c.position.start, c.position.end]), [[0, 3], [2, 5]])
  assert.equal(result.identity, "NOT_ASSERTED_BY_MATCH"); assert.equal(result.authority, "NOT_GRANTED")
  const same = fixture({ original: "target target", candidates: [] }), original = await same.resolver.search(same.anchor, same.request("original", { sourceKeys: ["urn:test:origin"] }))
  assert.equal(original.status, "AMBIGUOUS"); assert.equal(same.calls.length, 1, "the exact same origin snapshot can be searched without a second read")
})

test("CP08: prefix and suffix both participate in exact matching", async () => {
  const fx = fixture({ original: "LEFT target RIGHT", context: 6, candidates: ["LEFT target WRONG / WRONG target RIGHT", "LEFT target RIGHT / LEFT target RIGHT"] })
  assert.equal((await fx.resolver.search(fx.anchor, fx.request("none", { sourceKeys: ["urn:test:candidate:0"] }))).status, "MISSING")
  const two = await fx.resolver.search(fx.anchor, fx.request("two", { sourceKeys: ["urn:test:candidate:1"] }))
  assert.equal(two.status, "AMBIGUOUS"); assert.equal(two.candidates.length, 2)
})

test("CP08: code-point and UTF-8 byte positions remain distinct across BOM, astral and Korean text", async () => {
  const text = "\uFEFF🙂앞 target 뒤", fx = fixture({ candidates: [text] }), result = await fx.resolver.search(fx.anchor, fx.request()), match = result.candidates[0]!
  assert.equal(result.status, "MATCHED")
  assert.equal(match.position.start, Array.from(text.slice(0, text.indexOf("target"))).length)
  assert.equal(match.bytes.start, Buffer.byteLength(text.slice(0, text.indexOf("target"))))
  assert.notEqual(match.bytes.start, match.position.start)
  const bom = fixture({ original: "\uFEFFtarget", needle: "\uFEFFtarget", candidates: ["\uFEFFtarget"] })
  assert.equal((await bom.resolver.search(bom.anchor, bom.request())).status, "MATCHED")
  assert.ok(bom.anchor.quote.exact.startsWith("\uFEFF"), "UTF-8 BOM is not silently removed")
})

test("CP08: Unicode normalization, whitespace and case changes are never silently treated as equal", async () => {
  for (const [original, candidate] of [["café", "cafe\u0301"], ["Target", "target"], ["a b", "a  b"], ["a\nb", "a\r\nb"]] as const) {
    const fx = fixture({ original, needle: original, candidates: [candidate!] })
    assert.equal((await fx.resolver.search(fx.anchor, fx.request())).status, "MISSING")
  }
})

test("CP08: partial grapheme selections and matches are rejected instead of slicing combining marks or emoji", async () => {
  for (const original of ["e\u0301", "👩‍🚀"]) {
    assert.throws(() => createFragmentAnchor({ schema: "usl-fragment-anchor-input/v1", id: "urn:test:bad-range", source: pin(original, "g"),
      position: { type: "TextPositionSelector", start: 0, end: 1 }, provenance: ["urn:test:source"] }, Buffer.from(original)), /GRAPHEME/u)
  }
  for (const [original, candidate] of [["e", "e\u0301"], ["👩", "👩‍🚀"]] as const) {
    const fx = fixture({ original, needle: original, candidates: [candidate!] }), result = await fx.resolver.search(fx.anchor, fx.request())
    assert.equal(result.status, "MISSING"); assert.equal(result.excludedBoundaryMatches, 1)
  }
})

test("CP08: independent byte pins, supported text profiles and nonempty ranges are mandatory at capture", () => {
  const text = "target", input = { schema: "usl-fragment-anchor-input/v1", id: "urn:test:capture", source: pin(text, "v1"), position: { type: "TextPositionSelector", start: 0, end: 6 }, provenance: ["urn:test:p"] }
  assert.throws(() => createFragmentAnchor(input, Buffer.from("Target")), /DIGEST/u)
  assert.throws(() => createFragmentAnchor({ ...input, source: { ...input.source, revisionId: null } }, Buffer.from(text)))
  assert.throws(() => createFragmentAnchor({ ...input, source: { ...input.source, mediaType: "text/html" } }, Buffer.from(text)))
  assert.throws(() => createFragmentAnchor({ ...input, position: { ...input.position, end: 0 } }, Buffer.from(text)))
  const invalid = Buffer.from([0xff]); assert.throws(() => createFragmentAnchor({ ...input, source: pin(invalid, "bad"), position: { ...input.position, end: 1 } }, invalid), /UTF8/u)
})

test("CP08: a resealed selector still has to match actual origin bytes, even when registered by the owner", async () => {
  const fx = fixture(), altered = structuredClone(fx.anchor)
  altered.quote.exact = "planet"; altered.origin.bytes.digest = fragmentByteDigest(Buffer.from("planet"))
  const { digest: _, ...body } = altered, forged = { ...body, digest: contractDigest(body) }
  assert.equal(parseFragmentAnchor(forged).digest, forged.digest)
  const { digest: __, ...p } = fx.policy, policy = createFragmentResolverPolicy({ ...p, anchors: [{ id: forged.id, digest: forged.digest, originKey: "urn:test:origin" }] })
  const resolver = createFragmentResolver(policy, fx.reader, { wallNow: () => fx.clock.wall, monotonicNow: () => fx.clock.mono })
  const result = await resolver.search(forged, fx.request("forged", { policyDigest: policy.digest, expectedAnchorDigest: forged.digest }))
  assert.deepEqual(result.reasons, ["ORIGIN_SELECTOR_MISMATCH"]); assert.equal(fx.calls.length, 1); assert.equal(result.originVerification, "NOT_VERIFIED")
})

test("CP08: missing original bytes hold before any candidate lookup; quote copies alone grant no alias", async () => {
  const fx = fixture(); fx.values.delete("urn:test:origin")
  const result = await fx.resolver.search(fx.anchor, fx.request())
  assert.deepEqual(result.reasons, ["SOURCE_UNAVAILABLE"]); assert.equal(result.status, "HOLD"); assert.equal(result.complete, false); assert.equal(fx.calls.length, 1)
})

test("CP08: one unavailable candidate makes the search incomplete even if another exact candidate was found", async () => {
  const fx = fixture({ candidates: ["target", "unknown"] }); fx.values.delete("urn:test:candidate:1")
  const result = await fx.resolver.search(fx.anchor, fx.request())
  assert.equal(result.status, "HOLD"); assert.equal(result.complete, false); assert.equal(result.candidates.length, 1)
  assert.equal((await fx.resolver.readMatch(result, result.candidates[0]!.id)).status, "HOLD")
})

test("CP08: unknown revision and changed source identity or bytes cannot become verified matches", async () => {
  for (const kind of ["unknown", "revision", "identity", "bytes", "length"] as const) {
    const fx = fixture(); fx.use(async ctx => {
      const value = fx.values.get(ctx.source.key)!
      if (ctx.purpose === "ORIGIN") return value
      if (kind === "unknown") return { ...value, source: null }
      if (kind === "revision") return { ...value, source: { ...value.source, revisionId: "urn:test:other-revision" } }
      if (kind === "identity") return { ...value, source: { ...value.source, sourceId: "urn:test:other-source" } }
      return { ...value, bytes: Buffer.from(kind === "bytes" ? "!".repeat(value.bytes.length) : "x") }
    })
    const result = await fx.resolver.search(fx.anchor, fx.request())
    assert.equal(result.status, "HOLD", kind); assert.equal(result.candidates.length, 0)
  }
})

test("CP08: owner scope, reader pins, duplicate source selections and request URLs are checked before reads", async () => {
  const fx = fixture()
  for (const change of [{ sourceKeys: ["urn:test:outside"] }, { sourceKeys: ["urn:test:candidate:0", "urn:test:candidate:0"] },
    { policyDigest: contractDigest("wrong") }, { scopeDigest: contractDigest("wrong") }, { expectedAnchorDigest: contractDigest("wrong") }, { url: "https://outside.invalid/", token: "INERT_TEST_SECRET" }]) {
    assert.equal((await fx.resolver.search(fx.anchor, fx.request("bad", change))).status, "HOLD")
  }
  assert.equal(fx.calls.length, 0)
  assert.throws(() => createFragmentResolver(fx.policy, { ...fx.reader, descriptor: { ...descriptor, digest: contractDigest("other-reader") } }), /REGISTRATION/u)
})

test("CP08: same request reuses one observation and changed request content is not an automatic retry", async () => {
  const fx = fixture(), request = fx.request(), [one, two] = await Promise.all([fx.resolver.search(fx.anchor, request), fx.resolver.search(fx.anchor, request)])
  assert.equal(one, two); assert.equal(fx.calls.length, 2)
  assert.equal(await fx.resolver.search(fx.anchor, request), one); assert.equal(fx.calls.length, 2)
  assert.deepEqual((await fx.resolver.search(fx.anchor, fx.request("search", { sourceKeys: ["urn:test:origin"] }))).reasons, ["REQUEST_ID_REUSE"])
})

test("CP08: caller mutation cannot change captured scope or query after an asynchronous origin read", async () => {
  const fx = fixture(), request = fx.request(), pending = fx.resolver.search(fx.anchor, request)
  request.sourceKeys = ["urn:test:outside"]
  assert.equal((await pending).status, "MATCHED"); assert.deepEqual(fx.calls.map(c => c.source.key), ["urn:test:origin", "urn:test:candidate:0"])
})

test("CP08: readMatch requires a live explicit selection and rechecks bytes rather than returning a cached quote", async () => {
  const fx = fixture(), result = await fx.resolver.search(fx.anchor, fx.request()), candidate = result.candidates[0]!
  assert.equal((await fx.resolver.readMatch(structuredClone(result), candidate.id)).status, "HOLD"); assert.equal(fx.calls.length, 2)
  fx.values.delete(candidate.sourceKey)
  const read = await fx.resolver.readMatch(result, candidate.id)
  assert.equal(read.status, "HOLD"); if (read.status === "HOLD") assert.deepEqual(read.reasons, ["SOURCE_UNAVAILABLE"])
})

test("CP08: exhausted read/step/match/report budgets never report a complete unique match", async () => {
  for (const policy of [{ maxReadCalls: 1 }, { maxReadBytes: 1 }, { maxSteps: 3 }, { maxMatches: 1 }, { maxReportBytes: 8192 }]) {
    const fx = fixture({ original: "x", needle: "x", candidates: ["x".repeat(100)], policy }), result = await fx.resolver.search(fx.anchor, fx.request())
    assert.equal(result.status, "HOLD", JSON.stringify(policy)); assert.equal(result.complete, false)
    if (policy.maxReportBytes) { assert.equal(result.outputTruncated, true); assert.equal(result.candidates.length, 0) }
  }
})

test("CP08: cumulative request/read reservations remain spent after errors and explicit retries", async () => {
  const fx = fixture({ policy: { maxRequests: 2, maxReadCalls: 1 } }); fx.use(async () => { throw new Error("private source path and token") })
  assert.deepEqual((await fx.resolver.search(fx.anchor, fx.request("first"))).reasons, ["SOURCE_READ_FAILED"])
  assert.deepEqual((await fx.resolver.search(fx.anchor, fx.request("second"))).reasons, ["READ_BUDGET"])
  assert.deepEqual((await fx.resolver.search(fx.anchor, fx.request("third"))).reasons, ["REQUEST_BUDGET"])
  assert.equal(fx.calls.length, 1); assert.equal(fx.resolver.usage().reservedReadBytes, fx.anchor.origin.source.byteLength)
})

test("CP08: timeout and late callbacks cannot mutate a completed HOLD observation", async () => {
  const fx = fixture({ policy: { timeoutMs: 10 } }); let release!: (value: Awaited<ReturnType<FragmentReader["readSource"]>>) => void, signal!: AbortSignal
  fx.use(async (_ctx, s) => { signal = s; return new Promise(resolve => { release = resolve }) })
  const result = await fx.resolver.search(fx.anchor, fx.request()), before = JSON.stringify(result)
  assert.deepEqual(result.reasons, ["DEADLINE"]); assert.equal(signal.aborted, true)
  release(fx.values.get("urn:test:origin")!); await tick()
  assert.equal(JSON.stringify(result), before); assert.equal(fx.resolver.usage().actualReadBytes, 0); assert.equal(fx.calls.length, 1)
})

test("CP08: cancellation, expiration, revocation and regressing clocks prevent source access", async () => {
  for (const mode of ["cancel", "expired", "revoked", "wall", "monotonic"] as const) {
    const fx = fixture(), controller = new AbortController()
    if (mode === "cancel") controller.abort(); if (mode === "expired") fx.clock.mono = 60_000; if (mode === "revoked") fx.resolver.revoke()
    if (mode === "wall") fx.clock.wall--; if (mode === "monotonic") fx.clock.mono--
    assert.equal((await fx.resolver.search(fx.anchor, fx.request(), controller.signal)).status, "HOLD"); assert.equal(fx.calls.length, 0)
  }
  const fx = fixture(); fx.use(async () => new Promise(() => {})); const pending = fx.resolver.search(fx.anchor, fx.request()); await tick(); fx.resolver.revoke()
  assert.deepEqual((await pending).reasons, ["OWNER_SCOPE_REVOKED"])
})

test("CP08: expiry during a response and a failed final read cannot refresh an older observation", async () => {
  const fx = fixture(), result = await fx.resolver.search(fx.anchor, fx.request()), calls = fx.calls.length
  fx.clock.wall += 60_000
  assert.equal((await fx.resolver.search(fx.anchor, fx.request())).status, "HOLD")
  assert.equal((await fx.resolver.readMatch(result, result.candidates[0]!.id)).status, "HOLD"); assert.equal(fx.calls.length, calls)
  const other = fixture(); other.use(async ctx => { other.clock.mono = 60_000; return other.values.get(ctx.source.key)! })
  assert.deepEqual((await other.resolver.search(other.anchor, other.request())).reasons, ["OWNER_SCOPE_EXPIRED"])
})

test("CP08: KMP matches agree with an independent overlapping string-search oracle", async () => {
  let seed = 7
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed }
  for (let i = 0; i < 40; i++) {
    const text = Array.from({ length: 50 }, () => ["a", "b", "🙂", "e\u0301"][(random() >>> 16) % 4]).join("") + "ababa", fx = fixture({ original: "aba", needle: "aba", candidates: [text] })
    const boundaries = new Set<number>([0, text.length]); for (const s of new Intl.Segmenter("und", { granularity: "grapheme" }).segment(text)) boundaries.add(s.index)
    const expected: number[][] = []
    for (let at = text.indexOf("aba"); at >= 0; at = text.indexOf("aba", at + 1)) if (boundaries.has(at) && boundaries.has(at + 3)) {
      expected.push([Array.from(text.slice(0, at)).length, Buffer.byteLength(text.slice(0, at))])
    }
    const result = await fx.resolver.search(fx.anchor, fx.request())
    assert.deepEqual(result.candidates.map(c => [c.position.start, c.bytes.start]), expected)
  }
})

test("CP08: large repeated-prefix text has bounded linear work and preserves a match at the end", async () => {
  const text = "a".repeat(256 * 1024) + "b", fx = fixture({ original: "aaaaab", needle: "aaaaab", candidates: [text], policy: { maxSteps: 2 * 1024 * 1024 } })
  const result = await fx.resolver.search(fx.anchor, fx.request())
  assert.equal(result.status, "MATCHED", JSON.stringify(result.reasons)); assert.equal(result.candidates[0]?.position.start, text.length - 6)
  assert.ok(result.usage.steps < text.length * 7 + 100)
})

test("CP08: partial counters preserve excluded grapheme hits when a later match exhausts the budget", async () => {
  const fx = fixture({ original: "e", needle: "e", candidates: ["e\u0301 e e"], policy: { maxMatches: 1 } })
  const result = await fx.resolver.search(fx.anchor, fx.request())
  assert.equal(result.status, "HOLD"); assert.equal(result.candidates.length, 1); assert.equal(result.excludedBoundaryMatches, 1)
})

test("CP08: a reserved but revoked lookup is not reported as an actual owner call", async () => {
  const fx = fixture(), pending = fx.resolver.search(fx.anchor, fx.request())
  queueMicrotask(() => fx.resolver.revoke())
  const result = await pending
  assert.equal(result.status, "HOLD"); assert.equal(fx.calls.length, 0)
  assert.equal(result.usage.readCalls, 0); assert.equal(result.usage.reservedReadBytes, fx.anchor.origin.source.byteLength)
  assert.equal(result.usage.readReservations, 1)
})

test("CP08: an oversized owner response is charged and cannot be used to bypass the lifetime read budget", async () => {
  const fx = fixture({ policy: { maxReadBytes: 100 } })
  fx.use(async context => context.purpose === "ORIGIN" ? fx.values.get("urn:test:origin")! : { source: context.source.pin, bytes: Buffer.alloc(200) })
  const first = await fx.resolver.search(fx.anchor, fx.request("large"))
  assert.deepEqual(first.reasons, ["READ_BYTE_BUDGET"]); assert.ok(first.usage.chargedReadBytes > 100)
  assert.deepEqual((await fx.resolver.search(fx.anchor, fx.request("retry"))).reasons, ["READ_BUDGET"])
  assert.equal(fx.calls.length, 2)
})

test("CP08: identical quotes in other registered documents remain separate candidates, never identity aliases", async () => {
  const fx = fixture({ candidates: ["target", "target"] }), entries = fx.sourceEntries.map((entry, i) => i === 2 ? { ...entry, pin: { ...entry.pin, sourceId: "urn:test:other-document" } } : entry)
  fx.values.set(entries[2]!.key, { source: entries[2]!.pin, bytes: Buffer.from("target") })
  const { digest: _, ...body } = fx.policy, policy = createFragmentResolverPolicy({ ...body, sources: entries })
  const resolver = createFragmentResolver(policy, fx.reader, { wallNow: () => fx.clock.wall, monotonicNow: () => fx.clock.mono })
  const result = await resolver.search(fx.anchor, fx.request("other", { policyDigest: policy.digest }))
  assert.equal(result.status, "AMBIGUOUS"); assert.equal(result.candidates.length, 2)
  assert.deepEqual(result.candidates.map(c => c.sourceRelation), ["SAME_SOURCE_ID", "OTHER_REGISTERED_SOURCE"])
  assert.ok(result.candidates.every(c => c.identity === "NOT_ASSERTED_BY_MATCH"))
})

test("CP08: CPU scanning cannot overrun its real deadline when owner test clocks are stationary", async () => {
  const fx = fixture({ original: "aaaaab", needle: "aaaaab", candidates: ["a".repeat(256 * 1024) + "b"], policy: { timeoutMs: 1 } })
  const result = await fx.resolver.search(fx.anchor, fx.request())
  assert.equal(result.status, "HOLD"); assert.ok(result.reasons.includes("DEADLINE")); assert.equal(result.complete, false)
})

test("CP08: a stationary owner clock cannot extend the real lifetime of a source lease", async () => {
  const fx = fixture({ policy: { validUntil: new Date(at + 20).toISOString() } })
  await delay(25)
  assert.deepEqual((await fx.resolver.search(fx.anchor, fx.request())).reasons, ["OWNER_SCOPE_EXPIRED"])
  assert.equal(fx.calls.length, 0)
})
