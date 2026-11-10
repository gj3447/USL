import assert from "node:assert/strict"
import { test } from "node:test"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { createStandardInterchange, interchangeByteDigest, pinInterchangeContexts,
  type InterchangeRequest, type InterchangeResult, type RdfDataset } from "../src/addons/standard-interchange.js"

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#", XSD = "http://www.w3.org/2001/XMLSchema#"
const scope = "urn:test:scope", policy = pinInterchangeContexts([])
const engine = () => createStandardInterchange({ maxRequests: 128, maxTotalTimeMs: 300000, maxTotalOutputBytes: 256 * 1024 * 1024 })
function ok(result: InterchangeResult) { assert.equal(result.status, "OK", JSON.stringify(result)); if (result.status !== "OK") throw new Error("not OK"); return result }
function rejected(result: InterchangeResult, code?: string) { assert.equal(result.status, "REJECTED", result.status === "OK" ? `unexpected ${result.value.kind}, ${result.receipt.outputBytes} output bytes` : JSON.stringify(result)); if (result.status === "REJECTED" && code) assert.equal(result.issues[0]?.code, code) }
function data(result: InterchangeResult): RdfDataset { const r = ok(result); assert.equal(r.value.kind, "dataset"); if (r.value.kind !== "dataset") throw new Error("not dataset"); return r.value.dataset }
const read = (text = '<urn:s> <urn:p> "value" .', syntax: "N-Triples" | "N-Quads" | "Turtle" | "TriG" = "N-Triples", blankNodeScope = scope): InterchangeRequest => ({ operation: "read-rdf", text, syntax, blankNodeScope })
const ld = (document: unknown, action: "expand" | "compact" | "flatten" | "to-rdf" | "from-rdf" = "to-rdf"): Extract<InterchangeRequest, { operation: "jsonld" }> => ({ operation: "jsonld", text: JSON.stringify(document), action, blankNodeScope: scope, policy, expectedPolicyDigest: policy.digest })
const simpleLd = { "@id": "urn:s", "urn:p": [{ "@value": "01", "@type": XSD + "integer" }], "urn:q": [{ "@value": "안녕", "@language": "ko" }] }

test("RDF domain IRIs, lexical typed/language literals and named graphs survive syntax roundtrip", async () => {
  const e = engine(), source = '<urn:s> <urn:p> "01"^^<http://www.w3.org/2001/XMLSchema#integer> <urn:g> .\n<urn:s> <urn:q> "안녕"@ko .'
  const d = data(await e.run(read(source, "N-Quads")))
  assert.equal(d.quads.length, 2); assert.equal(d.quads[0]!.object.value, "01"); assert.equal(d.graphs.length, 2)
  const written = ok(await e.run({ operation: "write-rdf", text: JSON.stringify(d), syntax: "TriG" }))
  assert.equal(written.value.kind, "rdf-text"); if (written.value.kind !== "rdf-text") return
  const roundtrip = data(await e.run(read(written.value.text, "TriG")))
  assert.deepEqual(roundtrip, d)
  assert.equal(written.receipt.inputByteDigest, interchangeByteDigest(JSON.stringify(d)))
  assert(written.receipt.heapLimitBytes <= 170 * 1024 * 1024)
})

test("blank labels from independent scopes stay separate and export returns their bijective label map", async () => {
  const e = engine(), source = '_:x <urn:p> _:x .', a = data(await e.run(read(source, "N-Triples", "urn:scope:a"))), b = data(await e.run(read(source, "N-Triples", "urn:scope:b")))
  assert.notDeepEqual(a.quads[0]!.subject, b.quads[0]!.subject)
  const d = { ...a, quads: [...a.quads, ...b.quads], blankNodeScopes: [...a.blankNodeScopes, ...b.blankNodeScopes] }, out = ok(await e.run({ operation: "write-rdf", syntax: "N-Quads", text: JSON.stringify(d) }))
  if (out.value.kind !== "rdf-text") throw new Error("text expected")
  assert.equal(out.value.blankNodeMap.length, 2); assert.equal(new Set(out.value.blankNodeMap.map(x => x.label)).size, 2)
  const back = data(await e.run(read(out.value.text, "N-Quads")))
  assert.equal(new Set(back.quads.map(q => q.subject.value)).size, 2)
  for (const q of back.quads) assert.deepEqual(q.subject, q.object)
})

test("blank scope source collisions and duplicate scope declarations are rejected", async () => {
  const e = engine(), a = data(await e.run(read('_:x <urn:p> "a" .')))
  rejected(await e.run(read('_:x <urn:p> "b" .')), "BLANK_SCOPE_COLLISION")
  const b = data(await engine().run(read('_:x <urn:p> "b" .')))
  assert.notEqual(a.blankNodeScopes[0]!.sourceDigest, b.blankNodeScopes[0]!.sourceDigest)
  const merged = { ...a, quads: [...a.quads, ...b.quads], blankNodeScopes: [...a.blankNodeScopes, ...b.blankNodeScopes] }
  rejected(await e.run({ operation: "write-rdf", syntax: "N-Quads", text: JSON.stringify(merged) }), "BLANK_SCOPE_COLLISION")
  rejected(await e.run({ operation: "write-rdf", syntax: "N-Quads", text: JSON.stringify({ ...a, blankNodeScopes: [] }) }), "UNDECLARED_BLANK_SCOPE")
})

test("Turtle base, collections and blank property lists produce actual domain triples", async () => {
  const e = engine(), d = data(await e.run({ ...read('@prefix ex: <urn:ex:> . <s> ex:p [ ex:q ("a" "b") ] .', "Turtle"), baseIRI: "https://example.test/" }))
  assert.equal(d.quads.length, 6); assert(d.quads.some(q => q.subject.value === "https://example.test/s"))
  assert(d.quads.some(q => q.predicate.value === RDF + "first"))
})

test("RDF set duplicates are deduplicated, but input quad quota counts every emitted statement", async () => {
  const text = '<urn:s> <urn:p> "a" .\n<urn:s> <urn:p> "a" .'
  assert.equal(data(await engine().run(read(text))).quads.length, 1)
  rejected(await createStandardInterchange({ maxQuads: 1 }).run(read(text)), "QUAD_LIMIT")
})

test("RDF preserves valid non-ASCII whitespace in IRIs without accepting ASCII spaces", async () => {
  const e = engine(), source = '<urn:s\u00a0> <urn:p> <urn:o\u00a0> .'
  const d = data(await e.run(read(source)))
  assert.equal(d.quads[0]!.subject.value, 'urn:s\u00a0'); assert.equal(d.quads[0]!.object.value, 'urn:o\u00a0')
  const out = ok(await e.run({ operation: "write-rdf", syntax: "N-Quads", text: JSON.stringify(d) }))
  if (out.value.kind !== "rdf-text") throw new Error("text expected")
  assert.deepEqual(data(await e.run(read(out.value.text, "N-Quads"))), d)
  rejected(await e.run(read('<urn:s space> <urn:p> <urn:o> .')))
})

test("pinned context limit meters UTF-8 bytes rather than only JavaScript string length", () => {
  const document = JSON.stringify({ "@context": { p: "urn:p" }, note: '한'.repeat(45000) })
  assert(document.length < 128 * 1024); assert(Buffer.byteLength(document) > 128 * 1024)
  assert.throws(() => pinInterchangeContexts([{ url: "https://example.test/context", document, byteDigest: interchangeByteDigest(document) }]), /byte budget/)
  const small = JSON.stringify({ "@context": { p: "urn:p" }, note: '한'.repeat(40000) })
  assert.equal(pinInterchangeContexts([{ url: "https://example.test/context", document: small, byteDigest: interchangeByteDigest(small) }]).entries.length, 1)
})

test("empty TriG blocks and unrepresentable named graphs fail explicitly", async () => {
  const e = engine()
  for (const text of ['<urn:g> {}', 'GRAPH _:g { # comment\n }', '{ }', '<urn:g> { <urn:s> <urn:p> "a" . } <urn:empty> {}']) rejected(await e.run(read(text, "TriG")), "EMPTY_GRAPH_UNSUPPORTED")
  const d = data(await e.run(read('<urn:s> <urn:p> "a" <urn:g> .', "N-Quads")))
  for (const syntax of ["N-Triples", "Turtle"] as const) rejected(await e.run({ operation: "write-rdf", text: JSON.stringify(d), syntax }), "NAMED_GRAPH_UNREPRESENTABLE")
  d.graphs.push({ termType: "NamedNode", value: "urn:empty" })
  for (const syntax of ["N-Quads", "TriG"] as const) rejected(await e.run({ operation: "write-rdf", text: JSON.stringify(d), syntax }), "EMPTY_NAMED_GRAPH_UNREPRESENTABLE")
})

test("explicit RDF 1.1 profile rejects RDF-star, RDF 1.2, namespace rebinding and invalid syntax", async () => {
  const e = engine()
  for (const text of ['<< <urn:s> <urn:p> <urn:o> >> <urn:q> <urn:r> .', '<urn:s> <urn:p> "x"@en--ltr .', '@version "1.2" .']) rejected(await e.run(read(text, "Turtle")), "RDF12_OR_STAR_UNSUPPORTED")
  rejected(await e.run(read('@prefix a: <urn:a:> . @prefix a: <urn:b:> . a:s a:p a:o .', "Turtle")), "PREFIX_REBINDING")
  for (const text of ['<relative> <urn:p> <urn:o> .', '<urn:s> _:p <urn:o> .', '<urn:s> <urn:p> "unterminated .', '<urn:s> <urn:p> <urn:o> <urn:g> .']) rejected(await e.run(read(text)))
})

test("strict JSON input rejects duplicate keys, unsafe numbers and malformed Unicode", async () => {
  const e = engine()
  rejected(await e.run({ ...ld({}), text: '{"@id":"urn:a","@id":"urn:b"}' }), "DUPLICATE_JSON_KEY")
  rejected(await e.run(ld({ "@id": "urn:a", "urn:p": 9007199254740992 })), "UNSAFE_JSON_NUMBER")
  rejected(await e.run({ ...ld({}), text: '{"urn:p":"\\ud800"}' }), "INVALID_DOMAIN_DATA")
  rejected(await e.run({ ...read(), text: "\ud800" }), "INVALID_REQUEST")
})

test("JSON-LD expansion, compaction, flattening, RDF conversion and lexical roundtrip are real processor operations", async () => {
  const e = engine(), expanded = ok(await e.run(ld(simpleLd, "expand")))
  assert.equal(expanded.value.kind, "jsonld")
  const d = data(await e.run(ld(simpleLd))), from = ok(await e.run(ld(d, "from-rdf")))
  if (from.value.kind !== "jsonld") throw new Error("JSON-LD expected")
  assert.deepEqual(data(await e.run(ld(from.value.document))), d)
  const compacted = ok(await e.run({ ...ld(simpleLd, "compact"), context: JSON.stringify({ p: { "@id": "urn:p", "@type": XSD + "integer" }, q: "urn:q" }) }))
  if (compacted.value.kind !== "jsonld") throw new Error("JSON-LD expected")
  assert.equal((compacted.value.document as { p: string }).p, "01")
  assert.deepEqual(data(await e.run(ld(compacted.value.document))), d)
  const flat = ok(await e.run(ld({ "@id": "urn:a", "urn:child": simpleLd }, "flatten")))
  if (flat.value.kind !== "jsonld") throw new Error("JSON-LD expected")
  assert.equal((flat.value.document as unknown[]).length, 2)
  assert.deepEqual(data(await e.run(ld(flat.value.document))).quads.length, 3)
})

test("JSON-LD JSON literals and direction use explicit RDF datatypes", async () => {
  const d = data(await engine().run(ld({ "@id": "urn:a", "urn:json": { "@value": { "@domainKey": [1, true, null] }, "@type": "@json" }, "urn:direction": { "@value": "text", "@language": "en", "@direction": "rtl" } })))
  assert(d.quads.some(q => q.object.termType === "Literal" && q.object.datatype === RDF + "JSON"))
  assert(d.quads.some(q => q.object.termType === "Literal" && q.object.datatype === "https://www.w3.org/ns/i18n#en_rtl"))
})

test("JSON-LD losses and unknown keywords are not silently dropped", async () => {
  const e = engine()
  rejected(await e.run(ld({ "@id": "urn:a", "@future": "x", "urn:p": "x" })), "UNKNOWN_JSONLD_KEYWORD")
  rejected(await e.run(ld({ "@id": "urn:g", "@graph": [] })), "EMPTY_GRAPH_UNSUPPORTED")
  rejected(await e.run(ld({ "@id": "urn:a", "urn:p": { "@value": "x", "@index": "i" } })), "JSONLD_INDEX_NOT_RDF")
  for (const document of [{ "@id": "urn:a", ignored: "x" }, { "@id": "relative", "urn:p": "x" }, { "@id": "urn:a", "_:predicate": "x" }]) rejected(await e.run(ld(document)))
  rejected(await e.run(ld("https://example.test/document")), "JSONLD_DOCUMENT_REQUIRED")
  const proto = { "@id": "urn:a", "urn:p": { "@value": { ["__proto__"]: "domain data" }, "@type": "@json" } }
  rejected(await e.run(ld(proto)), "JSONLD_UNREPRESENTABLE_KEY")
})

test("pinned context bytes and independently expected policy digest prevent same-URL substitution", async () => {
  const e = engine(), url = "https://example.test/context", document = JSON.stringify({ "@context": { p: "urn:p" } })
  const p = pinInterchangeContexts([{ url, document, byteDigest: interchangeByteDigest(document) }])
  const request = { ...ld({ "@context": url, "@id": "urn:s", p: "x" }), policy: p, expectedPolicyDigest: p.digest }
  assert.equal(data(await e.run(request)).quads[0]!.predicate.value, "urn:p")
  const changed = JSON.stringify({ "@context": { p: "urn:changed" } }), other = pinInterchangeContexts([{ url, document: changed, byteDigest: interchangeByteDigest(changed) }])
  rejected(await e.run({ ...request, policy: other }), "CONTEXT_POLICY_CHANGED")
  const forged = structuredClone(p); forged.entries[0]!.document = changed
  rejected(await e.run({ ...request, policy: forged }), "CONTEXT_POLICY_CHANGED")
  assert.throws(() => pinInterchangeContexts([{ url, document: changed, byteDigest: interchangeByteDigest(document) }]), /CONTEXT_BYTES_CHANGED/)
  assert.throws(() => pinInterchangeContexts([p.entries[0]!, p.entries[0]!]), /DUPLICATE_CONTEXT_URL/)
})

test("context loading never falls back to network, including nested imports", async t => {
  let hits = 0; const server = createServer((_req, res) => { hits++; res.end('{"@context":{}}') })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const port = (server.address() as { port: number }).port, url = `http://127.0.0.1:${port}/context`, e = engine()
  rejected(await e.run(ld({ "@context": url, "@id": "urn:a", p: "x" })), "UNPINNED_CONTEXT")
  const document = JSON.stringify({ "@context": { "@import": url + "/nested", p: "urn:p" } }), p = pinInterchangeContexts([{ url, document, byteDigest: interchangeByteDigest(document) }])
  rejected(await e.run({ ...ld({ "@context": url, "@id": "urn:a", p: "x" }), policy: p, expectedPolicyDigest: p.digest }), "UNPINNED_CONTEXT")
  assert.equal(hits, 0)
})

const lpg = { schema: "usl-domain-lpg/v1", namespace: "urn:test:lpg", provenance: { revision: "r1", source: "urn:dataset" },
  nodes: [{ id: "a/한글", labels: ["Person", "Agent"], properties: { score: 1.5, mixed: [true, null, "01"], ["__proto__"]: "literal" }, provenance: { source: "urn:a" } },
    { id: "b", labels: [], properties: {}, provenance: null }, { id: "c", labels: ["File"], properties: { value: false }, provenance: ["urn:c"] }],
  relations: [{ id: "a/한글", labels: ["Transfer"], properties: { time: "2026-01-01" }, provenance: { evidence: "urn:e" },
    roles: [{ name: "actor", node: "a/한글", ordinal: 10 }, { name: "recipient", node: "b", ordinal: 20 }, { name: "object", node: "c", ordinal: 30 }] }] }

test("LPG IDs, labels, typed JSON properties, provenance and n-ary role names/ordinals survive RDF syntax roundtrip", async () => {
  const e = engine(), d = data(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(lpg) }))
  assert(d.quads.some(q => q.predicate.value.endsWith(":ordinal") && q.object.value === "20"))
  assert(d.quads.some(q => q.predicate.value.endsWith(":name") && q.object.value === "recipient"))
  const written = ok(await e.run({ operation: "write-rdf", syntax: "Turtle", text: JSON.stringify(d) }))
  if (written.value.kind !== "rdf-text") throw new Error("text expected")
  const back = data(await e.run(read(written.value.text, "Turtle"))), restored = ok(await e.run({ operation: "rdf-to-lpg", text: JSON.stringify(back) }))
  if (restored.value.kind !== "lpg") throw new Error("LPG expected")
  assert.deepEqual(restored.value.document, lpg)
})

test("LPG mapping refuses unaccounted triples, identity changes, duplicate roles and missing endpoint nodes", async () => {
  const e = engine(), d = data(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(lpg) }))
  d.quads.push({ ...d.quads[0]!, predicate: { termType: "NamedNode", value: "urn:extra" } })
  rejected(await e.run({ operation: "rdf-to-lpg", text: JSON.stringify(d) }), "UNACCOUNTED_DOMAIN_QUAD")
  const duplicate = structuredClone(lpg); duplicate.relations[0]!.roles[1]!.ordinal = 10
  rejected(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(duplicate) }), "DUPLICATE_ROLE_ORDINAL")
  const missing = structuredClone(lpg); missing.relations[0]!.roles[0]!.node = "unknown"
  rejected(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(missing) }), "UNKNOWN_ROLE_NODE")
  const changed = data(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(lpg) }))
  const id = changed.quads.find(q => q.predicate.value.endsWith(":id"))!; id.object = { termType: "Literal", value: "different", datatype: XSD + "string", language: "" }
  rejected(await e.run({ operation: "rdf-to-lpg", text: JSON.stringify(changed) }))
})

test("LPG namespaces separate identical local IDs and mixed namespace mappings cannot silently merge", async () => {
  const e = engine(), a = data(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(lpg) })),
    b = data(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify({ ...lpg, namespace: "urn:other:lpg" }) }))
  const subjects = new Set(a.quads.map(q => q.subject.value)); assert(b.quads.every(q => !subjects.has(q.subject.value)))
  rejected(await e.run({ operation: "rdf-to-lpg", text: JSON.stringify({ ...a, quads: [...a.quads, ...b.quads] }) }), "LPG_MAPPING_NAMESPACE")
  const { namespace, ...missing } = lpg
  rejected(await e.run({ operation: "lpg-to-rdf", text: JSON.stringify(missing) }), "INVALID_DOMAIN_DATA")
})

test("timeouts, cancellation, output limits and lifetime reservations cannot return empty success", async () => {
  rejected(await createStandardInterchange({ timeoutMs: 1 }).run(read()), "TIMEOUT")
  const aborted = new AbortController(); aborted.abort(); rejected(await engine().run(read(), aborted.signal), "ABORTED")
  const controller = new AbortController(), e = engine(), pending = e.run(read(), controller.signal); controller.abort()
  rejected(await pending, "ABORTED"); assert.equal(e.usage().requests, 1)
  const text = '<urn:s> <urn:p> "' + "x".repeat(2000) + '" .'
  rejected(await createStandardInterchange({ maxOutputBytes: 1024 }).run(read(text)), "OUTPUT_LIMIT")
  rejected(await createStandardInterchange({ maxInputBytes: 4 }).run(read()), "INPUT_LIMIT")
  const once = createStandardInterchange({ maxRequests: 1, timeoutMs: 1 }); rejected(await once.run(read()), "TIMEOUT"); rejected(await once.run(read()), "REQUEST_BUDGET")
  assert.equal(once.usage().reservedTimeMs, 1)
  const budget = createStandardInterchange({ maxTotalTimeMs: 5000 }); ok(await budget.run(read())); rejected(await budget.run(read()), "LIFETIME_BUDGET")
})

test("large JSON-LD conversion obeys output and heap configuration and failure releases the engine", async t => {
  const e = createStandardInterchange({ heapMiB: 64, maxQuads: 20000, maxInputBytes: 2 * 1024 * 1024, maxOutputBytes: 4 * 1024 * 1024, timeoutMs: 15000 })
  const input = { "@graph": Array.from({ length: 20000 }, (_, i) => ({ "@id": "urn:stress:" + i, "urn:p": "value" })) }
  const result = await e.run(ld(input))
  rejected(result)
  if (result.status === "REJECTED") assert(["MEMORY_LIMIT", "OUTPUT_LIMIT", "TIMEOUT"].includes(result.issues[0]!.code), JSON.stringify(result))
  if (result.status === "REJECTED") t.diagnostic("stress rejection: " + result.issues[0]!.code)
  const after = ok(await e.run(read()))
  assert(after.receipt.heapLimitBytes <= 90 * 1024 * 1024)
})

test("busy conversion is rejected without queued hidden retry and engine becomes usable after exit", async () => {
  const e = engine(), first = e.run(read()); rejected(await e.run(read()), "BUSY"); ok(await first); ok(await e.run(read()))
  assert.equal(e.usage().requests, 2)
})

test("RDF to JSON-LD refuses JSON lexical loss while preserving RDF list and blank graph structure", async () => {
  const e = engine(), d = data(await e.run(read('<urn:s> <urn:p> "  false"^^<http://www.w3.org/1999/02/22-rdf-syntax-ns#JSON> .')))
  rejected(await e.run(ld(d, "from-rdf")), "RDF_ROUNDTRIP_LOSS")
  const list = data(await e.run(read('<urn:ref> <urn:graph> _:g . _:g { <urn:s> <urn:p> ("one" "two") . }', "TriG")))
  ok(await e.run(ld(list, "from-rdf")))
})

const corpusRoot = new URL("../research/standard-interchange/", import.meta.url)
const corpus = JSON.parse(await readFile(new URL("corpus.json", corpusRoot), "utf8")) as {
  sources: { path: string; sha256: string; bytes: number }[];
  cases: { id: string; input: string; expected?: string; context?: string; action?: string; syntax?: "N-Triples" | "N-Quads" | "Turtle" | "TriG"; status: string }[];
}
const fixture = (path: string) => readFile(new URL("fixtures/" + path, corpusRoot), "utf8")
test("selected official corpus keeps exact upstream bytes and independent expected outputs", async () => {
  assert.equal(corpus.cases.length, 14)
  for (const source of corpus.sources) {
    const bytes = await readFile(new URL("fixtures/" + source.path, corpusRoot))
    assert.equal(bytes.length, source.bytes); assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256)
  }
})
for (const c of corpus.cases) test("selected W3C case: " + c.id, async () => {
  const e = engine(), input = await fixture(c.input)
  if (c.syntax) {
    const result = await e.run(read(input, c.syntax))
    if (c.status === "REJECTED") rejected(result); else ok(result)
    return
  }
  const action = ({ toRdf: "to-rdf", fromRdf: "from-rdf" } as Record<string, string>)[c.action!] ?? c.action!
  const document = action === "from-rdf" ? data(await e.run(read(input, "N-Quads"))) : JSON.parse(input)
  const request = ld(document, action as Extract<InterchangeRequest, { operation: "jsonld" }>["action"])
  if (c.context) request.context = await fixture(c.context)
  const result = await e.run(request)
  if (c.status === "REJECTED") { rejected(result); return }
  const value = ok(result).value, expected = await fixture(c.expected!)
  if (value.kind === "dataset") assert.deepEqual(value.dataset, data(await e.run(read(expected, "N-Quads"))))
  else if (value.kind === "jsonld") assert.deepEqual(value.document, JSON.parse(expected))
  else assert.fail("unexpected result kind")
})
