import assert from "node:assert/strict"
import { test, before, after } from "node:test"
import { createServer } from "node:http"
import { contractDigest } from "../src/contract-core.js"
import { createGraphEngineAdapter, type GraphCall, type GraphEngineRequest, type GraphEngineResult } from "../src/addons/graph-engine-adapter.js"
import { graphEngineLimitsSchema } from "../src/addons/graph-engine-model.js"
import { createRdfLibGraphEngine } from "../src/addons/graph-engine-rdflib.js"
import { createRdfCanonicalizer } from "../src/addons/rdf-canonical-digest.js"
import { data, memoryOwner, request, N, L, B, Q, D } from "./graph-engine-fixture.js"
import { holdPythonEngineRuntime } from "./python-engine-runtime-fixture.js"

let pythonExecutable: string, runtime: Awaited<ReturnType<typeof holdPythonEngineRuntime>> | undefined
before(async () => { runtime = await holdPythonEngineRuntime(); pythonExecutable = runtime.executable })
after(async () => { await runtime?.close() })
const limits = { timeoutMs: 15000, maxCpuMs: 5000, maxRequests: 32, maxTotalTimeMs: 600000, maxTotalInputBytes: 128 * 1024 * 1024, maxTotalOutputBytes: 128 * 1024 * 1024 }
const ok = (r: GraphEngineResult) => { assert.equal(r.status, "OK", JSON.stringify(r)); return r.value! }
function directCall(r: GraphEngineRequest): GraphCall {
  const { id: _id, cache: _cache, ...meaning } = r
  return { request: r, requestDigest: contractDigest(r), bindingDigest: contractDigest(meaning), engineDigest: r.engineDigest, ownerDigest: r.ownerDigest,
    capability: r.operation === "UPDATE" ? "WRITE" : "READ", resultScope: r.id + ":result", deadlineUnixMs: Date.now() + 15000, limits: graphEngineLimitsSchema.parse(limits) }
}
const withoutQuery = (r: GraphEngineRequest) => { delete r.query; return r }

// Expected values below come from RDF 1.1 / SPARQL Update semantics, not a
// second call to the same backend: direct-vs-adapter agreement missed these bugs.
test("RDF11 simple, explicit and computed string terms have the same query identity", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(data([
    Q(N("urn:s"), "urn:p", L("a")), Q(N("urn:s"), "urn:n", L("01", "http://www.w3.org/2001/XMLSchema#integer")),
  ])), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  const queries = [
    ['ASK { <urn:s> <urn:p> "a" }', true],
    ['ASK { <urn:s> <urn:p> "a"^^<http://www.w3.org/2001/XMLSchema#string> }', true],
    ['ASK { <urn:s> <urn:p> ?v FILTER(sameTerm(?v, "a"^^<http://www.w3.org/2001/XMLSchema#string>)) }', true],
    ['ASK { BIND(STRDT("a", <http://www.w3.org/2001/XMLSchema#string>) AS ?v) <urn:s> <urn:p> ?v }', true],
    ['ASK { { SELECT (CONCAT("a", "") AS ?v) WHERE {} } <urn:s> <urn:p> ?v }', true],
    ['ASK { <urn:s> <urn:n> ?v FILTER(sameTerm(?v, "1"^^<http://www.w3.org/2001/XMLSchema#integer>)) }', false],
  ] as const
  for (const [i, [query, expected]] of queries.entries()) {
    const value = ok(await adapter.execute(request(engine, owner, `urn:rdf11:ask:${i}`, "ASK", { query })))
    assert.deepEqual(value, { kind: "BOOLEAN", value: expected }, query)
  }
  const rows = ok(await adapter.execute(request(engine, owner, "urn:rdf11:select", "SELECT", { query: 'SELECT ?s WHERE { ?s <urn:p> "a" }' })))
  assert.deepEqual(rows, { kind: "BINDINGS", variables: ["s"], rows: [{ s: N("urn:s") }] })
})

test("RDF11 INSERT and DELETE string constants use graph-set term identity", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable })
  for (const [i, literal] of ['"a"', '"a"^^<http://www.w3.org/2001/XMLSchema#string>'].entries()) {
    const owner = memoryOwner(data([Q(N("urn:s"), "urn:p", L("a"))])), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
    ok(await adapter.execute(request(engine, owner, `urn:rdf11:insert:${i}`, "UPDATE", { query: `INSERT DATA { <urn:s> <urn:p> ${literal} }` })))
    const afterInsert = owner.value(); if (afterInsert.schema !== "usl-rdf-dataset/v1") throw new Error("RDF expected")
    assert.deepEqual(afterInsert.quads, [Q(N("urn:s"), "urn:p", L("a"))])
    ok(await adapter.execute(request(engine, owner, `urn:rdf11:delete:${i}`, "UPDATE", { query: `DELETE DATA { <urn:s> <urn:p> ${literal} }` })))
    const afterDelete = owner.value(); if (afterDelete.schema !== "usl-rdf-dataset/v1") throw new Error("RDF expected")
    assert.equal(afterDelete.quads.length, 0)
  }
})

test("RDF11 string identity reaches EXISTS patterns, so NOT EXISTS cannot delete matching data", async () => {
  const XS = '"a"^^<http://www.w3.org/2001/XMLSchema#string>'
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(data([Q(N("urn:s"), "urn:p", L("a"))])), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [i, [query, expected]] of ([
    [`ASK { ?s ?p ?o FILTER EXISTS { ?s <urn:p> ${XS} } }`, true],
    [`ASK { ?s ?p ?o FILTER NOT EXISTS { ?s <urn:p> ${XS} } }`, false],
    [`ASK { ?s ?p ?o FILTER NOT EXISTS { ?s <urn:p> "b" } }`, true],
  ] as const).entries()) assert.deepEqual(ok(await adapter.execute(request(engine, owner, `urn:rdf11:exists:${i}`, "ASK", { query }))), { kind: "BOOLEAN", value: expected }, query)
  ok(await adapter.execute(request(engine, owner, "urn:rdf11:exists:delete", "UPDATE", { query: `DELETE { ?s ?p ?o } WHERE { ?s ?p ?o FILTER NOT EXISTS { ?s <urn:p> ${XS} } }` })))
  const kept = owner.value(); if (kept.schema !== "usl-rdf-dataset/v1") throw new Error("RDF expected")
  assert.deepEqual(kept.quads, [Q(N("urn:s"), "urn:p", L("a"))])
})

test("RDF11 string identity also holds in SHACL SPARQL constraints", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(data([Q(N("urn:s"), "urn:p", L("a"))])), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  const shapes = data([
    Q(N("urn:shape"), RDF + "type", N(SH + "NodeShape")), Q(N("urn:shape"), SH + "targetNode", N("urn:s")),
    Q(N("urn:shape"), SH + "sparql", N("urn:constraint")),
    Q(N("urn:constraint"), SH + "select", L('SELECT $this WHERE { $this <urn:p> ?v FILTER(!sameTerm(?v, "a"^^<http://www.w3.org/2001/XMLSchema#string>)) }')),
  ])
  const result = ok(await adapter.execute(withoutQuery(request(engine, owner, "urn:rdf11:shacl", "VALIDATE", { shapes }))))
  assert.equal(result.kind, "VALIDATION"); if (result.kind === "VALIDATION") { assert.equal(result.conforms, true); assert.equal(result.results.length, 0) }
})

test("fresh INSERT DATA labels cannot capture source blank nodes or earlier insertions", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), original = B("existing"), owner = memoryOwner(data([Q(original, "urn:p", N("urn:old"))])), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  const query = 'INSERT DATA { _:source_0 <urn:new> <urn:target> ; <urn:also> <urn:target> }'
  for (let i = 0; i < 2; i++) {
    const r = request(engine, owner, `urn:fresh:${i}`, "UPDATE", { query })
    ok(await adapter.execute(r))
    const current = owner.value(); if (current.schema !== "usl-rdf-dataset/v1") throw new Error("RDF expected")
    const added = current.quads.filter(q => q.subject.termType === "BlankNode" && q.subject.scope === r.id + ":result")
    assert.equal(added.length, 2); assert.deepEqual(added[0]!.subject, added[1]!.subject)
    assert.deepEqual(current.quads.filter(q => contractDigest(q.subject) === contractDigest(original)), [Q(original, "urn:p", N("urn:old"))])
    assert.equal(current.quads.length, 1 + (i + 1) * 2)
  }
})

test("DELETE blank-node templates are rejected before owner read or commit", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(data([Q(B("existing"), "urn:p", N("urn:old"))])), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [i, query] of ['DELETE DATA { _:source_0 <urn:p> <urn:old> }', 'DELETE { _:source_0 <urn:p> ?o } WHERE { ?s <urn:p> ?o }'].entries()) {
    const result = await adapter.execute(request(engine, owner, `urn:bad-delete:${i}`, "UPDATE", { query }))
    assert.equal(result.code, "DELETE_BLANK_NODE_FORBIDDEN", JSON.stringify(result))
  }
  assert.equal(owner.state.reads, 0); assert.equal(owner.state.commits, 0)
})
async function canonical(dataset: unknown) {
  const result = await createRdfCanonicalizer().canonicalize({ format: "usl-rdf-dataset/v1", text: JSON.stringify(dataset) })
  assert.equal(result.status, "OK", JSON.stringify(result)); if (result.status !== "OK") throw new Error("canonical dataset expected")
  return result.datasetDigest.digest
}

test("actual RDFLib ASK/SELECT direct and owner-adapter paths preserve booleans, lexical literals and blank scopes", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), input = data([Q(B("original"), "urn:p", L("01", "http://www.w3.org/2001/XMLSchema#integer")), Q(N("urn:s"), "urn:q", L("text"))]), owner = memoryOwner(input), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [operation, query] of [["ASK", "ASK { ?s <urn:p> ?v }"], ["SELECT", "SELECT ?s ?v ?missing WHERE { ?s <urn:p> ?v OPTIONAL { ?s <urn:missing> ?missing } }"]] as const) {
    const r = request(engine, owner, "urn:actual:" + operation, operation, { query }), call = directCall(r)
    const plan = await engine.inspect(call, new AbortController().signal) as any
    assert.equal(plan.status, "OK", JSON.stringify(plan))
    const direct = await engine.evaluate(call, plan, input, new AbortController().signal) as any
    assert.equal(direct.status, "OK", JSON.stringify(direct))
    const actual = ok(await adapter.execute(r)); assert.deepEqual(actual, direct.value)
    if (actual.kind === "BINDINGS") {
      assert.equal(actual.rows[0]!.v!.value, "01"); assert.deepEqual(actual.rows[0]!.s, B("original")); assert.equal("missing" in actual.rows[0]!, false)
    }
  }
  assert.equal(owner.state.commits, 0)
})

test("actual CONSTRUCT and DESCRIBE return graph data equivalent to direct execution", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), input = data(), owner = memoryOwner(input), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [operation, query] of [["CONSTRUCT", "CONSTRUCT { _:new <urn:copied> ?v } WHERE { <urn:s> <urn:p> ?v }"], ["DESCRIBE", "DESCRIBE <urn:s>"]] as const) {
    const r = request(engine, owner, "urn:actual:" + operation, operation, { query }), call = directCall(r)
    const plan = await engine.inspect(call, new AbortController().signal) as any
    const direct = await engine.evaluate(call, plan, input, new AbortController().signal) as any
    assert.equal(direct.status, "OK", JSON.stringify(direct)); const actual = ok(await adapter.execute(r))
    assert.equal(actual.kind, "GRAPH"); if (actual.kind !== "GRAPH") throw new Error("graph expected")
    assert.equal(await canonical(actual.dataset), await canonical(direct.value.dataset))
    if (operation === "CONSTRUCT") assert(actual.dataset.blankNodeScopes.some(s => s.scope === call.resultScope && s.sourceDigest === call.requestDigest))
  }
})

test("RDFLib default graph remains separate from a valid named graph using its usual sentinel IRI", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(data([Q(N("urn:s"), "urn:p", L("default")), Q(N("urn:s"), "urn:p", L("named"), N("urn:x-rdflib:default"))])), a = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [id, query, expected] of [["default", "SELECT ?v WHERE { <urn:s> <urn:p> ?v }", "default"], ["named", "SELECT ?v WHERE { GRAPH <urn:x-rdflib:default> { <urn:s> <urn:p> ?v } }", "named"],
    ["from", "SELECT ?v FROM <urn:x-rdflib:default> WHERE { <urn:s> <urn:p> ?v }", "named"]]) {
    const value = ok(await a.execute(request(engine, owner, "urn:graph:" + id, "SELECT", { query: query! })))
    assert.equal(value.kind, "BINDINGS"); if (value.kind === "BINDINGS") assert.deepEqual(value.rows.map(r => r.v!.value), [expected])
  }
})

test("SERVICE SILENT, missing FROM and LOAD cannot become empty success or access a local endpoint", async t => {
  let calls = 0; const server = createServer((_req, res) => { calls++; res.end('secret') })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/data`, engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(), a = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [id, operation, query, code] of [["service", "ASK", `ASK { SERVICE SILENT <${url}> { ?s ?p ?o } }`, "UNREGISTERED_QUERY_IO"],
    ["from", "SELECT", `SELECT ?s FROM <${url}> WHERE { ?s ?p ?o }`, "DATASET_CLAUSE_NOT_IN_SNAPSHOT"], ["load", "UPDATE", `LOAD <${url}>`, "UNREGISTERED_QUERY_IO"]] as const) {
    const result = await a.execute(request(engine, owner, "urn:io:" + id, operation, { query }))
    assert.equal(result.status, "ERROR", JSON.stringify(result)); assert.equal(result.code, code); assert.equal(result.value, undefined)
  }
  assert.equal(calls, 0); assert.equal(owner.state.commits, 0)
  ok(await a.execute(request(engine, owner, "urn:literal-service", "ASK", { query: 'ASK { FILTER("SERVICE" = "SERVICE") }' })))
})

const SH = "http://www.w3.org/ns/shacl#", RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#", RDFS = "http://www.w3.org/2000/01/rdf-schema#", OWL = "http://www.w3.org/2002/07/owl#"
const shapes = data([Q(N("urn:shape"), RDF + "type", N(SH + "NodeShape")), Q(N("urn:shape"), SH + "targetNode", N("urn:s")), Q(N("urn:shape"), SH + "property", B("constraint", "urn:shape-scope")),
  Q(B("constraint", "urn:shape-scope"), SH + "path", N("urn:required")), Q(B("constraint", "urn:shape-scope"), SH + "minCount", L("1", "http://www.w3.org/2001/XMLSchema#integer")), Q(B("constraint", "urn:shape-scope"), SH + "severity", N(SH + "Warning"))])

test("actual SHACL preserves report severity and profile-specific conforms compared with the direct engine", async () => {
  const input = data(), owner = memoryOwner(input)
  for (const allowWarnings of [false, true]) {
    const engine = await createRdfLibGraphEngine({ pythonExecutable, allowWarnings }), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
    const r = withoutQuery(request(engine, owner, "urn:validate:" + allowWarnings, "VALIDATE", { shapes })), call = directCall(r)
    const plan = await engine.inspect(call, new AbortController().signal) as any, direct = await engine.evaluate(call, plan, input, new AbortController().signal) as any
    assert.equal(direct.status, "OK", JSON.stringify(direct))
    const actual = ok(await adapter.execute(r)); assert.equal(actual.kind, "VALIDATION")
    if (actual.kind !== "VALIDATION") throw new Error("validation report expected")
    assert.equal(actual.conforms, allowWarnings); assert.equal(actual.conforms, direct.value.conforms)
    assert.deepEqual(actual.results.map(r => r.severity), [SH + "Warning"])
    assert.equal(await canonical(actual.report), await canonical(direct.value.report))
  }
})

test("selected RDFS and OWL-RL inference match direct execution without publishing owner changes", async () => {
  const input = data([Q(N("urn:A"), RDFS + "subClassOf", N("urn:B")), Q(N("urn:x"), RDF + "type", N("urn:A")),
    Q(N("urn:p"), RDF + "type", N(OWL + "TransitiveProperty")), Q(N("urn:a"), "urn:p", N("urn:b")), Q(N("urn:b"), "urn:p", N("urn:c"))]), owner = memoryOwner(input), engine = await createRdfLibGraphEngine({ pythonExecutable }), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const operation of ["RDFS", "OWL_RL"] as const) {
    const r = withoutQuery(request(engine, owner, "urn:infer:" + operation, operation)), call = directCall(r)
    const plan = await engine.inspect(call, new AbortController().signal) as any, direct = await engine.evaluate(call, plan, input, new AbortController().signal) as any
    assert.equal(direct.status, "OK", JSON.stringify(direct)); const actual = ok(await adapter.execute(r))
    if (actual.kind !== "GRAPH") throw new Error("graph expected")
    assert.equal(await canonical(actual.dataset), await canonical(direct.value.dataset))
    assert(actual.dataset.quads.some(q => q.subject.value === (operation === "RDFS" ? "urn:x" : "urn:a") && q.object.value === (operation === "RDFS" ? "urn:B" : "urn:c")))
  }
  assert.equal(owner.state.commits, 0); assert.deepEqual(owner.value(), input)
})

test("actual SPARQL update is a proposal until owner CAS; read-only authorization prevents all effects", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  const query = 'INSERT DATA { <urn:s> <urn:new> "effect" }', denied = request(engine, owner, "urn:update:denied", "UPDATE", { query })
  owner.state.writable = false; assert.equal((await adapter.execute(denied)).code, "OWNER_AUTHORIZATION_DENIED"); assert.equal(owner.state.commits, 0)
  owner.state.writable = true
  const r = request(engine, owner, "urn:update:allowed", "UPDATE", { query }), call = directCall(r), original = owner.value()
  const plan = await engine.inspect(call, new AbortController().signal) as any, direct = await engine.evaluate(call, plan, original, new AbortController().signal) as any
  assert.equal(direct.status, "OK", JSON.stringify(direct)); assert.deepEqual(owner.value(), original)
  const actual = await adapter.execute(r); assert.equal(actual.effect, "COMMITTED", JSON.stringify(actual)); assert.equal(owner.state.commits, 1)
  assert.equal(await canonical(owner.value()), await canonical(direct.value.dataset))
})

test("actual parser rejects declared query/update mismatch and syntax errors", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(), adapter = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [id, query, code] of [["kind", "SELECT ?s WHERE { ?s ?p ?o }", "OPERATION_KIND_MISMATCH"], ["syntax", "ASK { broken", "QUERY_SYNTAX_ERROR"]]) {
    const result = await adapter.execute(request(engine, owner, "urn:error:" + id, "ASK", { query: query! }))
    assert.equal(result.status, "ERROR", JSON.stringify(result)); assert.equal(result.code, code); assert.equal(result.value, undefined)
  }
})

test("actual engine enforces CPU, output and row budgets and propagates cancellation", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(data([Q(N("urn:a"), "urn:p", L("x".repeat(2000))), Q(N("urn:b"), "urn:p", L("second"))]))
  const r = request(engine, owner, "urn:limits", "SELECT", { query: "SELECT ?v ?x WHERE { ?s <urn:p> ?v VALUES ?x { 1 2 } }" })
  for (const [options, code] of [[{ maxCpuMs: 100 }, "CPU_LIMIT"], [{ timeoutMs: 20 }, "TIMEOUT"], [{ maxOutputBytes: 1024 }, "OUTPUT_LIMIT"], [{ maxItems: 2 }, "ITEM_LIMIT"]] as const) {
    const result = await createGraphEngineAdapter(engine, owner.owner, { ...limits, ...options }).execute(r)
    assert.equal(result.code, code, JSON.stringify(result)); assert.equal(result.value, undefined)
  }
  const aborted = new AbortController(); aborted.abort()
  assert.equal((await createGraphEngineAdapter(engine, owner.owner, limits).execute(r, aborted.signal)).code, "ABORTED")
  const controller = new AbortController(), call = directCall(r)
  const timer = setTimeout(() => controller.abort(), 30)
  try { const result = await engine.inspect(call, controller.signal) as any; assert.equal(result.code, "ABORTED"); assert.equal(result.value, undefined) }
  finally { clearTimeout(timer) }
  assert.equal(owner.state.commits, 0)
})

test("SHACL imports, JavaScript and SPARQL SERVICE are rejected before validation", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(), a = createGraphEngineAdapter(engine, owner.owner, limits)
  for (const [id, predicate, object, code] of [
    ["imports", OWL + "imports", N("https://example.invalid/shapes"), "SHAPE_IMPORTS_UNSUPPORTED"],
    ["js", SH + "jsFunctionName", L("fetchData"), "SHACL_JS_UNSUPPORTED"],
    ["service", SH + "select", L("SELECT ?this WHERE { SERVICE SILENT <https://example.invalid/sparql> { ?this ?p ?o } }"), "UNREGISTERED_QUERY_IO"],
  ] as const) {
    const result = await a.execute(withoutQuery(request(engine, owner, "urn:shape:" + id, "VALIDATE", { shapes: data([Q(N("urn:shape"), predicate, object)]) })))
    assert.equal(result.code, code, JSON.stringify(result)); assert.equal(result.value, undefined)
  }
  assert.equal(owner.state.reads, 0)
})

test("actual update conflict and lost-reply reconciliation preserve the owner effect exactly once", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), owner = memoryOwner(), a = createGraphEngineAdapter(engine, owner.owner, limits)
  const extra = { query: 'INSERT DATA { <urn:s> <urn:once> "effect" }' }
  owner.state.conflict = true
  assert.equal((await a.execute(request(engine, owner, "urn:real-conflict", "UPDATE", extra))).status, "CONFLICT")
  owner.state.conflict = false; owner.state.loseReply = true
  const r = request(engine, owner, "urn:real-lost", "UPDATE", extra)
  assert.equal((await a.execute(r)).status, "UNKNOWN")
  assert.equal(owner.value().schema, "usl-rdf-dataset/v1")
  const reconciled = await a.reconcile(r.id)
  assert.equal(reconciled.effect, "COMMITTED"); assert.equal(owner.state.commits, 2)
  assert.equal((await a.execute(r)).code, "MUTATION_REPLAY_NOT_EXECUTED"); assert.equal(owner.state.commits, 2)
})

test("private default graph does not add a phantom named graph and empty named graphs survive updates", async () => {
  const engine = await createRdfLibGraphEngine({ pythonExecutable }), input = data()
  input.graphs.push(N("urn:empty"))
  const owner = memoryOwner(input), a = createGraphEngineAdapter(engine, owner.owner, limits)
  const result = ok(await a.execute(request(engine, owner, "urn:graph-names", "SELECT", { query: "SELECT ?g WHERE { GRAPH ?g {} }" })))
  assert.equal(result.kind, "BINDINGS"); if (result.kind === "BINDINGS") assert.deepEqual(result.rows.map(r => r.g!.value), ["urn:empty"])
  const updated = ok(await a.execute(request(engine, owner, "urn:empty-update", "UPDATE", { query: 'INSERT DATA { <urn:s> <urn:changed> "v" }' })))
  assert.equal(updated.kind, "UPDATE")
  const current = owner.value(); if (current.schema !== "usl-rdf-dataset/v1") throw new Error("RDF expected")
  assert.deepEqual(current.graphs, [D, N("urn:empty")])
})
