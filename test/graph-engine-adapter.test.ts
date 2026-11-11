import assert from "node:assert/strict"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createGraphEngineAdapter, graphEngineDescriptor, type GraphEngineResult } from "../src/addons/graph-engine-adapter.js"
import { data, fakeEngine, memoryOwner, request, N, L, Q, B } from "./graph-engine-fixture.js"

const ok = (r: GraphEngineResult) => { assert.equal(r.status, "OK", JSON.stringify(r)); return r }
test("owner engine pins and callbacks are required; read rights do not grant update", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  o.state.writable = false
  assert.equal((await a.execute(request(e.port, o, "urn:update", "UPDATE"))).code, "OWNER_AUTHORIZATION_DENIED")
  assert.equal(o.state.commits, 0); assert.equal(o.state.reads, 0); assert.equal(e.state.evaluations, 0)
  const changed = request(e.port, o, "urn:bad", "ASK", { engineDigest: "sha256:" + "0".repeat(64) })
  assert.equal((await a.execute(changed)).code, "OWNER_OR_ENGINE_PIN_MISMATCH")
  ok(await a.execute(request(e.port, o, "urn:read")))
  assert.equal(o.state.commits, 0)
})

test("parsed operation mismatch and unsupported GQL do not execute", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  e.state.actualOperation = "UPDATE"
  assert.equal((await a.execute(request(e.port, o))).code, "ENGINE_PLAN_MISMATCH")
  assert.equal(e.state.evaluations, 0); assert.equal(o.state.reads, 0)
  assert.equal((await a.execute(request(e.port, o, "urn:gql", "GQL_QUERY"))).code, "OPERATION_UNSUPPORTED")
})

test("snapshot revision/digest mismatches are held instead of querying substitute data", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner), r = request(e.port, o)
  o.replace(data([Q(N("urn:s"), "urn:p", L("new"))]))
  assert.equal((await a.execute(r)).code, "DATASET_PIN_MISMATCH"); assert.equal(e.state.evaluations, 0)
})

test("cache rechecks actual engine, owner permission and snapshot; a different profile does not inherit results", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  assert.equal(ok(await a.execute(request(e.port, o, "urn:r1", "ASK", { cache: "ALLOW" }))).receipt?.cache, "MISS")
  const cached = ok(await a.execute(request(e.port, o, "urn:r2", "ASK", { cache: "ALLOW" })))
  assert.equal(cached.receipt?.cache, "HIT"); assert.notEqual(cached.receipt?.requestDigest, cached.receipt?.executionRequestDigest)
  assert.equal(e.state.evaluations, 1); assert.equal(o.state.reads, 2)
  e.state.actualEngineDigest = contractDigest({ changed: true })
  assert.equal((await a.execute(request(e.port, o, "urn:r3", "ASK", { cache: "ALLOW" }))).code, "ENGINE_PLAN_MISMATCH")
  e.state.actualEngineDigest = a.engineDigest; o.state.revoked = true
  assert.equal((await a.execute(request(e.port, o, "urn:r4", "ASK", { cache: "ALLOW" }))).code, "OWNER_AUTHORIZATION_DENIED")
  o.state.revoked = false
  const e2 = fakeEngine(), descriptor = { ...e2.port.descriptor, version: "2" }
  e2.state.actualEngineDigest = contractDigest(descriptor)
  const b = createGraphEngineAdapter({ ...e2.port, descriptor }, o.owner)
  const r = request({ ...e2.port, descriptor }, o, "urn:r5", "ASK", { cache: "ALLOW" })
  assert.equal(ok(await b.execute(r)).receipt?.cache, "MISS"); assert.equal(e2.state.evaluations, 1)
})

test("engine errors and invalid result kinds never become successful empty query results", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  e.state.error = true; const failed = await a.execute(request(e.port, o))
  assert.equal(failed.status, "ERROR"); assert.equal(failed.code, "QUERY_ERROR"); assert.equal(failed.value, undefined)
  e.state.error = false; e.state.value = { kind: "BINDINGS", variables: [], rows: [] }
  assert.equal((await a.execute(request(e.port, o, "urn:bad-kind"))).status, "HOLD")
})

test("binding variables are preserved and foreign blank identities are rejected", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  e.state.value = { kind: "BINDINGS", variables: ["__proto__"], rows: [{ ["__proto__"]: L("data") }] }
  const result = ok(await a.execute(request(e.port, o, "urn:proto", "SELECT")))
  assert.equal(result.value?.kind, "BINDINGS")
  if (result.value?.kind === "BINDINGS") assert.deepEqual(Object.keys(result.value.rows[0]!), ["__proto__"])
  e.state.value = { kind: "BINDINGS", variables: ["x"], rows: [{ x: B("forged", "urn:foreign") }] }
  assert.equal((await a.execute(request(e.port, o, "urn:foreign-result", "SELECT"))).code, "FOREIGN_BLANK_IDENTITY")
})

test("update commits use owner CAS and operation identity; duplicate requests are not re-executed", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  const proposed = data([Q(N("urn:s"), "urn:p", L("changed"))]); e.state.value = { kind: "UPDATE", dataset: proposed }
  const r = request(e.port, o, "urn:operation", "UPDATE"), result = ok(await a.execute(r))
  assert.equal(result.effect, "COMMITTED"); assert.deepEqual(o.value(), proposed); assert.equal(o.state.commits, 1)
  assert.equal((await a.execute(r)).code, "MUTATION_REPLAY_NOT_EXECUTED"); assert.equal(o.state.commits, 1)
  assert.equal((await a.execute({ ...r, query: "different" })).code, "OPERATION_ID_CONFLICT")
})

test("lost update reply remains UNKNOWN and blocks new writes until exact owner reconciliation", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner)
  e.state.value = { kind: "UPDATE", dataset: data([Q(N("urn:s"), "urn:p", L("actual effect"))]) }; o.state.loseReply = true
  const r = request(e.port, o, "urn:lost", "UPDATE"), unknown = await a.execute(r)
  assert.equal(unknown.status, "UNKNOWN"); assert.equal(unknown.effect, "UNKNOWN"); assert.equal(o.state.commits, 1)
  assert.equal((await a.execute(request(e.port, o, "urn:new", "UPDATE"))).code, "DATASET_HAS_UNKNOWN_EFFECT")
  const reconciled = await a.reconcile(r.id)
  assert.equal(reconciled.status, "OK"); assert.equal(reconciled.effect, "COMMITTED"); assert.equal(o.state.commits, 1)
})

test("reconciliation remains available after the execution lifetime allowances are exhausted", async () => {
  const e = fakeEngine(), o = memoryOwner()
  const a = createGraphEngineAdapter(e.port, o.owner, { maxRequests: 1, timeoutMs: 1000, maxTotalTimeMs: 1000,
    maxCpuMs: 100, maxTotalCpuMs: 100, maxInputBytes: 1024, maxTotalInputBytes: 2048, maxOutputBytes: 1024, maxTotalOutputBytes: 1024 })
  o.state.loseReply = true
  const r = request(e.port, o, "urn:last-execution", "UPDATE")
  assert.equal((await a.execute(r)).status, "UNKNOWN"); assert.equal(o.state.commits, 1)
  assert.equal((await a.execute(request(e.port, o, "urn:budget-denied"))).code, "LIFETIME_BUDGET")
  const settled = await a.reconcile(r.id)
  assert.equal(settled.effect, "COMMITTED", JSON.stringify(settled)); assert.equal(o.state.commits, 1)
  assert.equal(a.usage().requests, 1); assert.equal(a.usage().reconciliations, 1)
  assert.equal(a.usage().totalRequests, 2); assert.equal(a.usage().totalReservedTimeMs, 2000)
  assert.equal((await a.execute(request(e.port, o, "urn:still-denied"))).code, "LIFETIME_BUDGET")
})

test("reconciliation allowance is shared, finite and never refunded after denied authorization", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter(e.port, o.owner, { maxReconciliations: 1 })
  o.state.loseReply = true
  const r = request(e.port, o, "urn:recovery-cap", "UPDATE")
  assert.equal((await a.execute(r)).status, "UNKNOWN")
  o.state.readable = false
  assert.equal((await a.reconcile(r.id)).code, "OWNER_AUTHORIZATION_DENIED")
  o.state.readable = true
  assert.equal((await a.reconcile(r.id)).code, "RECONCILIATION_BUDGET")
  assert.equal(a.usage().reconciliations, 1); assert.equal(o.state.commits, 1)
  assert.equal((await a.execute(request(e.port, o, "urn:uncertain-next", "UPDATE"))).code, "DATASET_HAS_UNKNOWN_EFFECT")
})

test("owner conflict and delivery revocation retain effect outcomes without exposing data", async () => {
  const e = fakeEngine(), o = memoryOwner(); o.state.conflict = true
  const a = createGraphEngineAdapter(e.port, o.owner), result = await a.execute(request(e.port, o, "urn:conflict", "UPDATE"))
  assert.equal(result.status, "CONFLICT"); assert.equal(result.effect, "NOT_APPLIED")
  o.state.conflict = false
  const base = o.owner.authorize, b = createGraphEngineAdapter(e.port, { ...o.owner, authorize: async (call, phase, signal) => ({ ...await base(call, phase, signal) as object, allowed: phase !== "DELIVER" }) })
  const committed = await b.execute(request(e.port, o, "urn:redacted", "UPDATE"))
  assert.equal(committed.status, "HOLD"); assert.equal(committed.effect, "COMMITTED"); assert.equal(committed.value, undefined)
})

test("timeouts, CPU/output limits and revocation keep reservations and expose no partial results", async () => {
  const e = fakeEngine(), o = memoryOwner(), a = createGraphEngineAdapter({ ...e.port, inspect: async () => new Promise(() => {}) }, o.owner, { timeoutMs: 500, maxRequests: 1 })
  assert.equal((await a.execute(request(e.port, o))).code, "TIMEOUT")
  assert.equal(a.usage().requests, 1); assert.equal(a.usage().reservedTimeMs, 500)
  assert.equal((await a.execute(request(e.port, o, "urn:next"))).code, "BUSY")
  const cpu = createGraphEngineAdapter(e.port, o.owner, { maxCpuMs: 100 }); e.state.cpuMs = 101
  assert.equal((await cpu.execute(request(e.port, o, "urn:cpu"))).code, "CPU_LIMIT")
  const revoked = createGraphEngineAdapter(e.port, o.owner); revoked.revoke()
  assert.equal((await revoked.execute(request(e.port, o, "urn:revoked"))).code, "REVOKED")
  e.state.cpuMs = 1; e.state.value = { kind: "BINDINGS", variables: ["x"], rows: [{ x: L("x".repeat(2000)) }] }
  const small = createGraphEngineAdapter(e.port, o.owner, { maxOutputBytes: 1024 })
  assert.equal((await small.execute(request(e.port, o, "urn:output", "SELECT"))).code, "OUTPUT_LIMIT")
})

test("an engine cannot mutate the retained source snapshot to legitimize a foreign blank identity", async () => {
  const e = fakeEngine(), o = memoryOwner(), original = o.value()
  const a = createGraphEngineAdapter({ ...e.port, async evaluate(call, plan, input) {
    if (input.schema !== "usl-rdf-dataset/v1") throw new Error("RDF expected")
    input.quads.push(Q(B("forged", "urn:foreign"), "urn:p", L("injected")))
    input.blankNodeScopes.push({ scope: "urn:foreign", sourceDigest: contractDigest({ foreign: true }) })
    e.state.value = { kind: "BINDINGS", variables: ["s"], rows: [{ s: B("forged", "urn:foreign") }] }
    return e.port.evaluate(call, plan, input, new AbortController().signal)
  } }, o.owner)
  assert.equal((await a.execute(request(e.port, o, "urn:mutating-engine", "SELECT"))).code, "FOREIGN_BLANK_IDENTITY")
  assert.deepEqual(o.value(), original)
})

test("an unsettled reconciliation cannot authorize another write while commit remains pending", async () => {
  const e = fakeEngine(), o = memoryOwner()
  let release!: () => void, began!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { began = resolve })
  const a = createGraphEngineAdapter(e.port, { ...o.owner,
    async commit() { began(); await held; throw new Error("late unavailable reply") },
    async reconcile(call) { return { status: "NOT_APPLIED", ownerDigest: call.ownerDigest, operationId: call.request.id, requestDigest: call.requestDigest, before: call.request.dataset, settled: false } },
  })
  const r = request(e.port, o, "urn:pending-effect", "UPDATE")
  try {
    const controller = new AbortController(), execution = a.execute(r, controller.signal)
    await Promise.race([started, execution.then(result => assert.fail("commit did not start: " + JSON.stringify(result)))])
    controller.abort()
    assert.equal((await execution).status, "UNKNOWN")
    const observed = await a.reconcile(r.id)
    assert.equal(observed.status, "UNKNOWN"); assert.equal(observed.code, "OWNER_EFFECT_NOT_SETTLED")
    assert.equal((await a.execute(request(e.port, o, "urn:next-effect", "UPDATE"))).code, "BUSY")
  } finally { release(); await new Promise(resolve => setImmediate(resolve)) }
  assert.equal((await a.execute(request(e.port, o, "urn:next-effect", "UPDATE"))).code, "DATASET_HAS_UNKNOWN_EFFECT")
})

test("input bytes and failed engine CPU remain bounded without a successful empty result", async () => {
  const e = fakeEngine(), o = memoryOwner()
  const small = createGraphEngineAdapter(e.port, o.owner, { maxInputBytes: 1024 })
  assert.equal((await small.execute(request(e.port, o, "urn:input", "ASK", { query: "x".repeat(2000) }))).code, "INPUT_LIMIT")
  assert.equal(o.state.reads, 0); assert.equal(e.state.evaluations, 0)
  const cpu = createGraphEngineAdapter({ ...e.port, async evaluate(call) {
    return { status: "ERROR", engineDigest: call.engineDigest, requestDigest: call.requestDigest, code: "QUERY_ERROR", detail: "fixture", cpuMs: 100 }
  } }, o.owner, { maxCpuMs: 100 })
  const result = await cpu.execute(request(e.port, o, "urn:failed-cpu"))
  assert.equal(result.code, "CPU_LIMIT"); assert.equal(result.value, undefined)
  assert.equal(cpu.usage().actualCpuMs, 101)
})

test("registered LPG contract fixture preserves typed values and keeps GQL writes separately authorized", async () => {
  const graph = { schema: "usl-domain-lpg/v1" as const, namespace: "urn:fixture:lpg", nodes: [{ id: "n", labels: ["Thing"], properties: { ["__proto__"]: { value: 1 } }, provenance: null }], relations: [], provenance: null }
  const e = fakeEngine(), o = memoryOwner(graph)
  const descriptor = graphEngineDescriptor({ ...e.port.descriptor, id: "urn:fixture:lpg-engine", model: "LPG", operations: ["GQL_QUERY", "GQL_UPDATE"] })
  e.state.actualEngineDigest = contractDigest(descriptor)
  const port = { ...e.port, descriptor }, a = createGraphEngineAdapter(port, o.owner)
  e.state.value = { kind: "LPG_TABLE", columns: ["node", "value"], rows: [["n", { ["__proto__"]: [1, true, null] }]] }
  const value = ok(await a.execute(request(port, o, "urn:lpg-read", "GQL_QUERY"))).value
  assert.deepEqual(value, e.state.value)
  e.state.value = { kind: "LPG_GRAPH", graph }
  assert.deepEqual(ok(await a.execute(request(port, o, "urn:lpg-graph", "GQL_QUERY"))).value, e.state.value)
  o.state.writable = false
  assert.equal((await a.execute(request(port, o, "urn:lpg-denied", "GQL_UPDATE"))).code, "OWNER_AUTHORIZATION_DENIED")
  o.state.writable = true; e.state.value = { kind: "UPDATE", dataset: graph }
  assert.equal(ok(await a.execute(request(port, o, "urn:lpg-write", "GQL_UPDATE"))).effect, "COMMITTED")
  assert.deepEqual(o.value(), graph)
  e.state.value = { kind: "LPG_TABLE", columns: ["x"], rows: [[1, 2]] }
  assert.equal((await a.execute(request(port, o, "urn:lpg-invalid", "GQL_QUERY"))).status, "HOLD")
})
