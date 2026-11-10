import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { createRdfCanonicalizer, type RdfCanonicalResult } from "../src/addons/rdf-canonical-digest.js"
import { createStandardInterchange, interchangeByteDigest, pinInterchangeContexts } from "../src/addons/standard-interchange.js"
import { contractDigest } from "../src/contract-core.js"

const nq = (text: string) => ({ format: "application/n-quads" as const, text })
const ok = (r: RdfCanonicalResult) => { assert.equal(r.status, "OK", r.status === "REJECTED" ? JSON.stringify(r.issues) : "OK"); if (r.status !== "OK") throw new Error("not OK"); return r }
const rejected = (r: RdfCanonicalResult, code?: string) => {
  assert.equal(r.status, "REJECTED", r.status === "OK" ? "unexpected successful digest" : JSON.stringify(r.issues))
  assert(!("datasetDigest" in r)); assert(!("value" in r))
  if (r.status === "REJECTED" && code) assert.equal(r.issues[0]!.code, code, JSON.stringify(r.issues))
}
const corpusRoot = new URL("../research/rdf-canonicalization/", import.meta.url)
const corpus = JSON.parse(await readFile(new URL("corpus.json", corpusRoot), "utf8")) as { entries: number; sources: { path: string; sha256: string; bytes: number }[] }
const fixture = (path: string) => readFile(new URL("fixtures/" + path, corpusRoot), "utf8")
const manifest = JSON.parse(await fixture("tests/manifest.jsonld")) as { entries: { id: string; type: string; action: string; result?: string; hashAlgorithm?: "SHA384"; computationalComplexity: string }[] }

test("RDFC raw bytes, existing USL contract digest and canonical dataset digest have distinct contracts", async () => {
  const engine = createRdfCanonicalizer(), a = ok(await engine.canonicalize(nq('_:a <urn:p> "01"^^<http://www.w3.org/2001/XMLSchema#integer> .\n_:a <urn:q> _:b .\n'))),
    b = ok(await engine.canonicalize(nq('_:x <urn:q> _:y .\n_:x <urn:p> "01"^^<http://www.w3.org/2001/XMLSchema#integer> .\n')))
  assert.notEqual(a.rawByteDigest.digest, b.rawByteDigest.digest); assert.notEqual(a.contractDigest.digest, b.contractDigest.digest)
  assert.deepEqual(a.datasetDigest, b.datasetDigest); assert.equal(a.value.canonicalNQuads, b.value.canonicalNQuads)
  assert.equal(a.contractDigest.digest, contractDigest(a.contractDigest.contract))
  const original = { b: 2, a: [1, "x"] }
  assert.equal(contractDigest(original), "sha256:" + createHash("sha256").update('{"a":[1,"x"],"b":2}').digest("hex"))
  assert.equal(a.datasetDigest.digest, interchangeByteDigest(a.value.canonicalNQuads))
  assert.equal(a.receipt.profile.authority, "NOT_GRANTED")
})

test("RDFC digest distinguishes role/predicate, IRI, literal lexical/datatype and graph changes", async () => {
  const e = createRdfCanonicalizer(), source = '<urn:s> <urn:role:agent> "01"^^<urn:type> <urn:g> .', base = ok(await e.canonicalize(nq(source)))
  for (const [from, to] of [["role:agent", "role:patient"], ["urn:s", "urn:other"], ['"01"', '"1"'], ["urn:type", "urn:another-type"], ["urn:g", "urn:other-graph"]]) {
    const changed = ok(await e.canonicalize(nq(source.replace(from!, to!)))); assert.notEqual(changed.datasetDigest.digest, base.datasetDigest.digest)
  }
})

test("direct N-Quads retains language spelling, comments inside terms and prototype-named blank graphs", async () => {
  const e = createRdfCanonicalizer(), r = ok(await e.canonicalize(nq('# comment\n_:__proto__ <urn:p#fragment> "#value"@EN-us _:constructor . # trailing\n')))
  assert.match(r.value.canonicalNQuads, /"#value"@EN-us/)
  assert.match(r.value.canonicalNQuads, /<urn:p#fragment>/)
  assert.deepEqual(new Set(r.value.blankNodeMap.map(m => m.inputLabel)), new Set(["__proto__", "constructor"]))
  assert.equal(r.contractDigest.contract.interpretation, "NQUADS_PRESERVE_LANGUAGE_CASE")
  assert.equal(r.value.blankNodes, 2)
})

test("RDFC sorts non-BMP and BMP characters by Unicode code points, including first-degree hashes", async () => {
  const e = createRdfCanonicalizer()
  const plain = '<urn:s> <urn:p> "\ue000" .\n<urn:s> <urn:p> "\u{10000}" .\n'
  const upstream = createRequire(import.meta.url)("rdf-canonize")
  assert.notEqual(await upstream.canonize(plain, { algorithm: "RDFC-1.0", inputFormat: "application/n-quads" }), plain, "the pinned upstream regression must remain visible")
  assert.equal(ok(await e.canonicalize(nq(plain))).value.canonicalNQuads, plain)
  // Independent first-degree vectors: correct x=a16f..., UTF-16 x=61fd...,
  // y(anchor4)=98d6...; Unicode ordering must therefore assign y before x.
  const input = '_:x <urn:p> "\ue000" .\n_:x <urn:p> "\u{10000}" .\n_:y <urn:p> "anchor4" .\n'
  const r = ok(await e.canonicalize(nq(input)))
  assert.equal(r.value.canonicalNQuads, '_:c14n0 <urn:p> "anchor4" .\n_:c14n1 <urn:p> "\ue000" .\n_:c14n1 <urn:p> "\u{10000}" .\n')
  assert.deepEqual(Object.fromEntries(r.value.blankNodeMap.map(m => [m.inputLabel, m.canonicalLabel])), { x: "c14n1", y: "c14n0" })
  assert.equal(r.value.deepIterations, 0)
})

test("canonicalization keeps independently scoped CP10 blank nodes separate", async () => {
  const p = createStandardInterchange(), data = []
  for (const scope of ["urn:scope:a", "urn:scope:b"]) {
    const r = await p.run({ operation: "read-rdf", syntax: "N-Quads", text: '_:x <urn:p> _:x .', blankNodeScope: scope })
    assert.equal(r.status, "OK"); if (r.status !== "OK" || r.value.kind !== "dataset") throw new Error("dataset expected")
    data.push(r.value.dataset)
  }
  const a = data[0]!, b = data[1]!, merged = { ...a, quads: [...a.quads, ...b.quads], blankNodeScopes: [...a.blankNodeScopes, ...b.blankNodeScopes] }
  const r = ok(await createRdfCanonicalizer().canonicalize({ format: "usl-rdf-dataset/v1", text: JSON.stringify(merged) }))
  assert.equal(r.value.blankNodes, 2); assert.equal(new Set(r.value.blankNodeMap.map(m => m.canonicalLabel)).size, 2)
  assert.deepEqual(new Set(r.value.blankNodeMap.map(m => m.scope)), new Set(["urn:scope:a", "urn:scope:b"]))
})

test("JSON-LD canonicalization uses pinned context bytes and rejects same-URL replacement without network fallback", async t => {
  let calls = 0; const server = createServer((_req, res) => { calls++; res.end('{}') })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/context`, doc = '{"@context":{"p":"urn:p"}}'
  const policy = pinInterchangeContexts([{ url, document: doc, byteDigest: interchangeByteDigest(doc) }]), e = createRdfCanonicalizer()
  const input = { format: "application/ld+json", text: JSON.stringify({ "@context": url, "@id": "urn:s", p: "hello" }), blankNodeScope: "urn:jsonld:source", policy, expectedPolicyDigest: policy.digest }
  const result = ok(await e.canonicalize(input)), direct = ok(await e.canonicalize(nq('<urn:s> <urn:p> "hello" .')))
  assert.deepEqual(result.datasetDigest, direct.datasetDigest); assert.equal(result.contractDigest.contract.contextPolicyDigest, policy.digest)
  assert(result.receipt.intermediateBytes > 0)
  const otherDoc = '{"@context":{"p":"urn:other"}}', other = pinInterchangeContexts([{ url, document: otherDoc, byteDigest: interchangeByteDigest(otherDoc) }])
  rejected(await e.canonicalize({ ...input, policy: other }), "CONTEXT_POLICY_CHANGED")
  const empty = pinInterchangeContexts([])
  rejected(await e.canonicalize({ ...input, policy: empty, expectedPolicyDigest: empty.digest }), "UNPINNED_CONTEXT")
  assert.equal(calls, 0)
})

test("missing/invalid source and rejected empty named graph never become an empty canonical digest", async () => {
  const e = createRdfCanonicalizer()
  rejected(await e.canonicalize({ format: "application/n-quads" }), "INVALID_REQUEST")
  rejected(await e.canonicalize(nq('<urn:s> <urn:p> "unterminated .')))
  rejected(await e.canonicalize(nq('<relative> <urn:p> <urn:o> .')))
  rejected(await e.canonicalize(nq('<urn:s> <urn:p> "\\uD800" .')))
  rejected(await e.canonicalize({ ...nq(''), expectedSourceByteDigest: 'sha256:' + '0'.repeat(64) }), "SOURCE_BYTES_CHANGED")
  rejected(await e.canonicalize({ ...nq(''), algorithm: "URDNA2015" }), "INVALID_REQUEST")
  rejected(await e.canonicalize({ format: "usl-rdf-dataset/v1", text: JSON.stringify({ schema: "usl-rdf-dataset/v1", quads: [], blankNodeScopes: [], graphs: [
    { termType: "DefaultGraph", value: "" }, { termType: "NamedNode", value: "urn:empty" },
  ] }) }), "EMPTY_NAMED_GRAPH_UNREPRESENTABLE")
  const empty = ok(await e.canonicalize(nq('')))
  assert.equal(empty.value.canonicalNQuads, ""); assert.equal(empty.datasetDigest.digest, interchangeByteDigest(""))
  // The values can coincide for identical byte strings; their algorithm-bearing fields remain different.
  assert.equal(empty.rawByteDigest.digest, empty.datasetDigest.digest)
  assert.notEqual(empty.rawByteDigest.algorithm, empty.datasetDigest.algorithm)
})

test("quad/blank limits count parsed statements and unique blank identities before canonical work", async () => {
  const duplicate = '<urn:s> <urn:p> "a" .\n<urn:s> <urn:p> "a" .'
  rejected(await createRdfCanonicalizer({ maxQuads: 1 }).canonicalize(nq(duplicate)), "QUAD_LIMIT")
  const r = ok(await createRdfCanonicalizer().canonicalize(nq(duplicate))); assert.equal(r.value.parsedQuads, 2); assert.equal(r.value.uniqueQuads, 1)
  rejected(await createRdfCanonicalizer({ maxBlankNodes: 1 }).canonicalize(nq('_:a <urn:p> _:b .')), "BLANK_NODE_LIMIT")
  ok(await createRdfCanonicalizer({ maxBlankNodes: 0, maxDeepIterations: 0 }).canonicalize(nq('<urn:s> <urn:p> <urn:o> .')))
  rejected(await createRdfCanonicalizer({ maxInputBytes: 3 }).canonicalize(nq(duplicate)), "INPUT_LIMIT")
})

test("symmetric blank graph terminates on deep-work budget without returning a partial hash", async () => {
  const e = createRdfCanonicalizer({ maxDeepIterations: 0 })
  rejected(await e.canonicalize(nq('_:a <urn:p> _:a .\n_:b <urn:p> _:b .')), "CANONICALIZATION_BUDGET")
  ok(await e.canonicalize(nq('_:a <urn:p> "unique" .')))
})

test("deadline, cancellation, output and intermediate limits preserve lifetime reservations", async () => {
  const once = createRdfCanonicalizer({ timeoutMs: 1, maxRequests: 1 })
  rejected(await once.canonicalize(nq('<urn:s> <urn:p> <urn:o> .')), "TIMEOUT")
  rejected(await once.canonicalize(nq('')), "REQUEST_BUDGET"); assert.equal(once.usage().reservedTimeMs, 1)
  const e = createRdfCanonicalizer(), c = new AbortController(), pending = e.canonicalize(nq('_:a <urn:p> _:b .'), c.signal); c.abort()
  rejected(await pending, "ABORTED"); assert.equal(e.usage().requests, 1)
  rejected(await createRdfCanonicalizer({ maxOutputBytes: 1024 }).canonicalize(nq('<urn:s> <urn:p> "' + 'x'.repeat(2000) + '" .')), "OUTPUT_LIMIT")
  const policy = pinInterchangeContexts([])
  rejected(await createRdfCanonicalizer({ maxIntermediateBytes: 1024 }).canonicalize({ format: "application/ld+json", text: JSON.stringify({ "@id": "urn:s", "urn:p": 'x'.repeat(2000) }), blankNodeScope: "urn:scope", policy, expectedPolicyDigest: policy.digest }), "OUTPUT_LIMIT")
  const budget = createRdfCanonicalizer({ maxTotalDeepIterations: 10000 })
  ok(await budget.canonicalize(nq(''))); rejected(await budget.canonicalize(nq('')), "LIFETIME_BUDGET")
  assert.equal(budget.usage().reservedDeepIterations, 10000)
})

test("canonicalizer heap budget is independent of parent heap flags and busy work is not queued", async () => {
  const e = createRdfCanonicalizer({ heapMiB: 128 }), first = e.canonicalize(nq('<urn:s> <urn:p> <urn:o> .'))
  rejected(await e.canonicalize(nq('')), "BUSY")
  const result = ok(await first); assert(result.value.runtime.heapLimitBytes <= 160 * 1024 * 1024)
  ok(await e.canonicalize(nq(''))); assert.equal(e.usage().requests, 2)
  assert.throws(() => createRdfCanonicalizer({ maxDeepIterations: Infinity }))
})

test("all pinned official RDFC corpus files retain their original bytes", async () => {
  assert.equal(corpus.entries, 86); assert.equal(manifest.entries.length, 86)
  for (const source of corpus.sources) {
    const b = await readFile(new URL("fixtures/" + source.path, corpusRoot))
    assert.equal(b.length, source.bytes); assert.equal(createHash("sha256").update(b).digest("hex"), source.sha256)
  }
})

for (const c of manifest.entries) test("official RDFC-1.0 " + c.id + " " + c.type, async () => {
  const negative = c.type === "rdfc:RDFC10NegativeEvalTest"
  const e = createRdfCanonicalizer({ maxDeepIterations: negative ? 1000 : 100000, maxOutputBytes: 64 * 1024, timeoutMs: 15000 })
  const r = await e.canonicalize({ ...nq(await fixture("tests/" + c.action)), messageDigestAlgorithm: c.hashAlgorithm ?? "SHA256" })
  if (negative) { rejected(r, "CANONICALIZATION_BUDGET"); return }
  const value = ok(r).value, expected = await fixture("tests/" + c.result!)
  if (c.type === "rdfc:RDFC10MapTest") assert.deepEqual(Object.fromEntries(value.blankNodeMap.map(m => [m.inputLabel, m.canonicalLabel])), JSON.parse(expected))
  else assert.equal(value.canonicalNQuads, expected)
})
