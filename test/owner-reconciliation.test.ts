import assert from "node:assert/strict"
import { test } from "node:test"
import { setImmediate as tick } from "node:timers/promises"
import { contractDigest } from "../src/contract-core.js"
import { createOwnerOperationIntent, createOwnerReconciliationHistory, createOwnerReconciliationHost, createOwnerReconciliationProfile,
  parseOwnerReconciliationHistory, parseOwnerReconciliationJournal, type OwnerReconciliationPorts, type OwnerStatusObservation } from "../src/addons/owner-reconciliation.js"

const at = "2026-11-09T00:00:00.000Z", now = Date.parse(at), ownerId = "urn:test:owner", resourceId = "urn:test:resource", scopeDigest = contractDigest({ read: "one resource" })
const intent = createOwnerOperationIntent({ schema: "usl-owner-operation-intent/v1", ownerId, action: "set", resourceId,
  namespace: "test-owner-v1", key: "old-operation", payload: { value: "old" }, declaredAt: at, meaning: "OWNER_OPERATION_INTENT" })
const makeHistory = (extra: Record<string, unknown> = {}) => createOwnerReconciliationHistory({ schema: "usl-owner-history-input/v1", id: "urn:test:history", ownerId, action: "set", resourceId,
  format: "OWNER_OPERATION_RECORD", document: { intent, receipt: { status: "SUCCEEDED", state: "old", bearer: "INERT_TEST_VALUE" } }, sourceLocator: "urn:test:original", recordedAt: at, ...extra })
const makeProfile = (extra: Record<string, unknown> = {}) => createOwnerReconciliationProfile({ schema: "usl-owner-reconciliation-profile/v1", id: "urn:test:profile", version: 1,
  ownerId, scopeDigest, validFrom: at, validUntil: new Date(now + 60_000).toISOString(), allowed: [{ operation: intent.operation, action: "set", resourceId, effectDomain: "TEST_STATE" }],
  statusLookup: "TERMINAL_OPERATION_STATUS", idempotency: { mode: "OWNER_DECLARED", scopeDigest, namespace: "test-owner-v1" }, conditionalUpdate: { mode: "OWNER_DECLARED", scopeDigest },
  cliBindings: [{ id: "cli-test-owner", action: "set", resourceId, hostDigest: contractDigest("host"), bindingsDigest: contractDigest("bindings") }], ...extra })
function fixture(options: { profile?: Record<string, unknown>; query?: OwnerReconciliationPorts["query"]; config?: Record<string, unknown> } = {}) {
  const history = makeHistory(), profile = makeProfile(options.profile), clock = { wall: now, mono: 0 }, seen: unknown[] = []
  let response: OwnerStatusObservation = { schema: "usl-owner-status-observation/v1", ownerId, scopeDigest, effectDomain: "TEST_STATE", operation: intent.operation,
    outcome: "APPLIED", terminal: true, observedAt: at, state: { resourceId, projection: { value: "current" }, token: "opaque-current-token" },
    evidence: [{ kind: "OWNER_STATUS", locator: "urn:test:owner-record", digest: contractDigest("current") }] }
  const host = createOwnerReconciliationHost({ profile, ...options.config }, { wallNow: () => clock.wall, monotonicNow: () => clock.mono,
    query: async (q, signal) => { seen.push(q); return options.query ? options.query(q, signal) : response } })
  const request = (id = "read", extra: Record<string, unknown> = {}) => ({ schema: "usl-owner-reconciliation-request/v1", id: `urn:test:${id}`, profileDigest: profile.digest,
    scopeDigest, expectedHistoricalDigest: history.digest, expectedStateDigest: null, ...extra })
  return { host, history, profile, clock, seen, request, change: (patch: Partial<OwnerStatusObservation>) => { response = { ...response, ...patch } } }
}
const data = (result: Awaited<ReturnType<ReturnType<typeof createOwnerReconciliationHost>["reconcile"]>>) => {
  assert.ok(result.observation && result.observation.data.kind === "OBSERVATION"); return result.observation.data
}
const planRequest = (state: { digest: string; ownerTokenDigest: string | null }, extra: Record<string, unknown> = {}) => ({ schema: "usl-owner-conditional-update-plan/v1", requestId: "urn:test:update-plan",
  newOperation: { ...intent.operation, key: "new-operation", semanticDigest: contractDigest("new operation meaning") }, expectedStateDigest: state.digest,
  expectedOwnerTokenDigest: state.ownerTokenDigest, desiredStateDigest: contractDigest("desired"), changeDigest: contractDigest("change"), ...extra })

test("CP14: history is immutable; current owner observation is separate and never exposes historical payload or credentials", async () => {
  const fx = fixture(), before = JSON.stringify(fx.history), r = await fx.host.reconcile(fx.history, fx.request())
  assert.equal(r.status, "OBSERVED"); assert.equal(data(r).stateComparison, "UNPINNED")
  assert.equal(data(r).currentState?.digest, contractDigest({ value: "current" }))
  assert.equal(JSON.stringify(fx.history), before); assert.deepEqual(fx.host.historicalArchive(fx.history.id), fx.history)
  assert.equal(Object.isFrozen(fx.history.document), true)
  assert.equal(JSON.stringify(fx.seen).includes("INERT_TEST_VALUE"), false)
  assert.equal(JSON.stringify(fx.seen).includes('"payload"'), false)
  assert.equal(JSON.stringify(fx.host.snapshotJournal()).includes("opaque-current-token"), false)
  assert.equal(data(r).ownerMutationsRequested, 0); assert.equal(data(r).exactlyOnce, "NOT_CLAIMED")
  assert.equal(parseOwnerReconciliationJournal(fx.host.snapshotJournal()).entries.length, 2)
})

test("CP14: changed historical intent, receipt, digest, and credential-bearing evidence locators are rejected", () => {
  const history = makeHistory(), changed = structuredClone(history)
  changed.document.receipt = { status: "changed" }
  assert.throws(() => parseOwnerReconciliationHistory(changed), /digest mismatch/u)
  assert.throws(() => makeHistory({ document: { intent: { ...intent, payload: { value: "different" } } } }), /binding mismatch/u)
  assert.throws(() => makeHistory({ sourceLocator: "https://example.test/?token=private" }))
  assert.throws(() => makeHistory({ sourceLocator: "https://user:password@example.test/" }))
})

for (const field of ["namespace", "key", "semanticDigest"] as const) test(`CP14: owner operation ${field} mismatch never reconciles an old success`, async () => {
  const fx = fixture(); fx.change({ operation: { ...intent.operation, [field]: field === "semanticDigest" ? contractDigest("wrong") : "other" } })
  const r = await fx.host.reconcile(fx.history, fx.request())
  assert.equal(r.status, "HOLD"); assert.equal(data(r).outcome, "UNKNOWN"); assert.equal(data(r).operationComparison, "MISMATCH")
})

for (const patch of [{ ownerId: "urn:other:owner" }, { scopeDigest: contractDigest("other") }, { effectDomain: "OTHER" },
  { state: { resourceId: "urn:other:resource", projection: {}, token: null } }]) test(`CP14: owner response scope mismatch ${Object.keys(patch)[0]} discards state`, async () => {
  const fx = fixture(); fx.change(patch); const r = await fx.host.reconcile(fx.history, fx.request())
  assert.equal(r.status, "HOLD"); assert.deepEqual(r.reasons, ["OWNER_RESPONSE_SCOPE_MISMATCH"]); assert.equal(data(r).currentState, null)
})

for (const outcome of ["PENDING", "UNKNOWN", "UNSUPPORTED"] as const) test(`CP14: ${outcome} is never inferred to mean not applied`, async () => {
  const fx = fixture(); fx.change({ outcome }); const r = await fx.host.reconcile(fx.history, fx.request())
  assert.equal(r.status, "HOLD"); assert.equal(data(r).outcome, "UNKNOWN"); assert.equal(fx.seen.length, 1)
})

test("CP14: only exact terminal owner NOT_APPLIED is an observed outcome; missing/nonterminal state holds", async () => {
  const fx = fixture(); fx.change({ outcome: "NOT_APPLIED" })
  assert.equal(data(await fx.host.reconcile(fx.history, fx.request("terminal"))).outcome, "NOT_APPLIED")
  fx.change({ terminal: false })
  assert.equal(data(await fx.host.reconcile(fx.history, fx.request("pending"))).outcome, "UNKNOWN")
  fx.change({ terminal: true, state: null })
  assert.equal((await fx.host.reconcile(fx.history, fx.request("absent"))).status, "HOLD")
})

test("CP14: unsupported lookup never calls owner; state-only status cannot promote historical success", async () => {
  const unsupported = fixture({ profile: { statusLookup: "UNSUPPORTED" } })
  assert.equal((await unsupported.host.reconcile(unsupported.history, unsupported.request())).status, "HOLD"); assert.equal(unsupported.seen.length, 0)
  const state = fixture({ profile: { statusLookup: "STATE_ONLY" } }), r = await state.host.reconcile(state.history, state.request())
  assert.equal(r.status, "HOLD"); assert.equal(data(r).operationComparison, "UNSUPPORTED"); assert.ok(data(r).currentState)
})

test("CP14: independently pinned state and owner token both detect drift", async () => {
  const fx = fixture(), original = data(await fx.host.reconcile(fx.history, fx.request())).currentState!
  assert.equal((await fx.host.reconcile(fx.history, fx.request("match", { expectedStateDigest: original.digest, expectedOwnerTokenDigest: original.ownerTokenDigest }))).status, "OBSERVED")
  fx.change({ state: { resourceId, projection: { value: "current" }, token: "new-token" } })
  assert.deepEqual((await fx.host.reconcile(fx.history, fx.request("token", { expectedStateDigest: original.digest, expectedOwnerTokenDigest: original.ownerTokenDigest }))).reasons, ["OWNER_STATE_DRIFT"])
  const drift = await fx.host.reconcile(fx.history, fx.request("state", { expectedStateDigest: contractDigest("not current") }))
  assert.equal(data(drift).stateComparison, "DRIFT"); assert.equal(drift.status, "HOLD")
})

test("CP14: repeated request shares one pending lookup; changed request identity holds", async () => {
  let release!: (v: unknown) => void
  const fx = fixture({ query: async () => new Promise(resolve => { release = resolve }) })
  const a = fx.host.reconcile(fx.history, fx.request()), b = fx.host.reconcile(fx.history, fx.request()); await tick()
  assert.equal(fx.seen.length, 1)
  assert.deepEqual((await fx.host.reconcile(fx.history, fx.request("read", { expectedStateDigest: contractDigest("different") }))).reasons, ["REQUEST_ID_REUSE"])
  release({ invalid: true }); const first = await a; assert.deepEqual(await b, first)
  assert.deepEqual(await fx.host.reconcile(fx.history, fx.request()), first); assert.equal(fx.seen.length, 1)
})

test("CP14: unresolved query reservation survives restart and does not invoke owner again", async () => {
  const fx = fixture({ query: async () => new Promise(() => {}) }), pending = fx.host.reconcile(fx.history, fx.request()); await tick()
  const saved = fx.host.snapshotJournal(), other = fixture({ config: { initialJournal: saved, expectedJournalDigest: saved.digest } })
  assert.deepEqual((await other.host.reconcile(other.history, other.request())).reasons, ["UNRESOLVED_QUERY_RESERVATION"])
  assert.equal(other.seen.length, 0); fx.host.revoke(); await pending
})

test("CP14: restored observations are historical and cumulative query budget cannot reset", async () => {
  const fx = fixture({ profile: { maxQueries: 1 } }); await fx.host.reconcile(fx.history, fx.request())
  const saved = fx.host.snapshotJournal(), other = fixture({ profile: { maxQueries: 1 }, config: { initialJournal: saved, expectedJournalDigest: saved.digest } })
  assert.deepEqual((await other.host.reconcile(other.history, other.request())).reasons, ["RESTORED_OBSERVATION_IS_HISTORICAL"])
  assert.deepEqual((await other.host.reconcile(other.history, other.request("new"))).reasons, ["OWNER_QUERY_OR_JOURNAL_BUDGET_EXCEEDED"])
  assert.equal(other.seen.length, 0)
  assert.throws(() => fixture({ config: { initialJournal: saved, expectedJournalDigest: contractDigest("other") } }), /pin mismatch/u)
})

test("CP14: reused historical ID with different bytes is rejected both live and after restart", async () => {
  const fx = fixture(); await fx.host.reconcile(fx.history, fx.request())
  const changed = makeHistory({ recordedAt: "2026-11-09T00:00:01.000Z" }), saved = fx.host.snapshotJournal()
  for (const host of [fx.host, fixture({ config: { initialJournal: saved, expectedJournalDigest: saved.digest } }).host]) {
    assert.deepEqual((await host.reconcile(changed, fx.request("new", { expectedHistoricalDigest: changed.digest }))).reasons, ["HISTORICAL_ID_REUSE"])
  }
})

test("CP14: expiration, revocation, future scope and clock regression prevent calls", async () => {
  for (const change of [(f: ReturnType<typeof fixture>) => { f.clock.wall += 60_000 }, (f: ReturnType<typeof fixture>) => f.host.revoke(),
    (f: ReturnType<typeof fixture>) => { f.clock.mono = -1 }, (f: ReturnType<typeof fixture>) => { f.clock.wall-- }]) {
    const fx = fixture(); change(fx); assert.equal((await fx.host.reconcile(fx.history, fx.request())).status, "HOLD"); assert.equal(fx.seen.length, 0)
  }
  const fx = fixture({ profile: { validFrom: new Date(now + 1000).toISOString() } })
  assert.deepEqual((await fx.host.reconcile(fx.history, fx.request())).reasons, ["OWNER_SCOPE_NOT_YET_VALID"]); assert.equal(fx.seen.length, 0)
})

test("CP14: elapsed monotonic lease cannot be extended by a stationary wall clock", async () => {
  const fx = fixture(); fx.clock.mono = 60_000
  assert.deepEqual((await fx.host.reconcile(fx.history, fx.request())).reasons, ["OWNER_SCOPE_EXPIRED"]); assert.equal(fx.seen.length, 0)
})

test("CP14: timeout aborts once; late owner response cannot append or become an observed success", async () => {
  let release!: (v: unknown) => void, signal!: AbortSignal
  const fx = fixture({ profile: { timeoutMs: 10 }, query: async (_, s) => { signal = s; return new Promise(resolve => { release = resolve }) } })
  const r = await fx.host.reconcile(fx.history, fx.request()), snapshot = fx.host.snapshotJournal()
  assert.deepEqual(r.reasons, ["OWNER_QUERY_TIMEOUT"]); assert.equal(signal.aborted, true)
  release({ outcome: "APPLIED" }); await tick(); assert.deepEqual(fx.host.snapshotJournal(), snapshot); assert.equal(fx.seen.length, 1)
})

test("CP14: scope lease deadline cancels a pending owner query before its larger query timeout", async () => {
  const fx = fixture({ profile: { validUntil: new Date(now + 10).toISOString(), timeoutMs: 1000 }, query: async () => new Promise(() => {}) })
  assert.deepEqual((await fx.host.reconcile(fx.history, fx.request())).reasons, ["OWNER_SCOPE_EXPIRED"])
})

test("CP14: cancellation and scope revocation after dispatch append HOLD without retry", async () => {
  for (const cancel of [true, false]) {
    const fx = fixture({ query: async () => new Promise(() => {}) }), abort = new AbortController(), pending = fx.host.reconcile(fx.history, fx.request(), abort.signal)
    await tick(); if (cancel) abort.abort(); else fx.host.revoke()
    assert.deepEqual((await pending).reasons, [cancel ? "CANCELLED" : "OWNER_SCOPE_REVOKED"])
    assert.equal(fx.host.snapshotJournal().entries.length, 2); assert.equal(fx.seen.length, 1)
  }
})

test("CP14: invalid or oversized owner response and private exception messages are sanitized", async () => {
  for (const query of [async () => { throw new Error("secret owner path and token") }, async () => ({ oversized: "x".repeat(1000) })]) {
    const fx = fixture({ profile: { maxResponseBytes: 128 }, query }), r = await fx.host.reconcile(fx.history, fx.request())
    assert.deepEqual(r.reasons, ["OWNER_QUERY_FAILED_OR_INVALID_RESPONSE"]); assert.equal(JSON.stringify(fx.host.snapshotJournal()).includes("secret owner"), false)
  }
})

test("CP14: journal and historical byte budgets refuse a query before its callback", async () => {
  for (const profile of [{ maxJournalBytes: 32768 }, { maxHistoricalBytes: 1 }]) {
    const fx = fixture({ profile }); assert.equal((await fx.host.reconcile(fx.history, fx.request())).status, "HOLD"); assert.equal(fx.seen.length, 0)
  }
})

test("CP14: conditional plan requires live observation, fresh state/token match and a distinct new operation", async () => {
  const fx = fixture(), observed = await fx.host.reconcile(fx.history, fx.request()), state = data(observed).currentState!
  const copied = await fx.host.prepareConditionalUpdate(structuredClone(observed.observation!), planRequest(state))
  assert.equal(copied.status, "HOLD"); assert.ok(copied.reasons.includes("LIVE_OWNER_OBSERVATION_REQUIRED"))
  const replay = await fx.host.prepareConditionalUpdate(observed.observation!, planRequest(state, { newOperation: intent.operation }))
  assert.equal(replay.status, "HOLD")
  assert.ok(replay.reasons.includes("HISTORICAL_OPERATION_REPLAY_FORBIDDEN")); assert.equal(fx.seen.length, 1)
  const prepared = await fx.host.prepareConditionalUpdate(observed.observation!, planRequest(state))
  assert.equal(prepared.status, "OWNER_REVIEW_REQUIRED"); assert.equal(fx.seen.length, 2)
  if (prepared.status === "OWNER_REVIEW_REQUIRED") {
    assert.equal(prepared.plan.schema, "usl-prepared-owner-conditional-intent/v1")
    assert.equal(prepared.plan.execution, "NOT_REQUESTED"); assert.equal(prepared.plan.authorization, "SEPARATE_OWNER_APPROVAL_REQUIRED")
    assert.equal(prepared.plan.payloadVerification, "NOT_PERFORMED"); assert.equal(prepared.plan.ownerMutationsRequested, 0)
  }
  assert.equal("apply" in fx.host, false)
})

test("CP14: state changes before conditional planning hold; original historical bytes stay untouched", async () => {
  const fx = fixture(), r = await fx.host.reconcile(fx.history, fx.request()), state = data(r).currentState!
  fx.change({ state: { resourceId, projection: { value: "later" }, token: "later-token" } })
  const update = await fx.host.prepareConditionalUpdate(r.observation!, planRequest(state))
  assert.equal(update.status, "HOLD"); assert.ok(update.reasons.includes("OWNER_STATE_DRIFT")); assert.equal(fx.seen.length, 2)
  assert.deepEqual(fx.host.historicalArchive(fx.history.id), fx.history)
})

test("CP14: owner with unknown/unsupported CAS or idempotency cannot produce a conditional plan", async () => {
  for (const profile of [{ conditionalUpdate: { mode: "UNSUPPORTED", scopeDigest: null } }, { idempotency: { mode: "UNKNOWN", scopeDigest: null, namespace: null } }]) {
    const fx = fixture({ profile }), r = await fx.host.reconcile(fx.history, fx.request())
    const update = await fx.host.prepareConditionalUpdate(r.observation!, planRequest(data(r).currentState!))
    assert.equal(update.status, "HOLD"); assert.equal(fx.seen.length, 1)
  }
})

test("CP14: journal chain alteration and self-rehashed unsupported success promotion are rejected", async () => {
  const fx = fixture(); fx.change({ outcome: "UNKNOWN" }); await fx.host.reconcile(fx.history, fx.request())
  const changed = structuredClone(fx.host.snapshotJournal()); changed.entries[1]!.recordedAt = "2026-11-10T00:00:00.000Z"
  assert.throws(() => parseOwnerReconciliationJournal(changed), /chain/u)
  const forged = structuredClone(fx.host.snapshotJournal()), entry = forged.entries[1]!
  if (entry.data.kind === "OBSERVATION") { entry.data.disposition = "OBSERVED"; entry.data.reasons = [] }
  const { digest: _, ...body } = entry; entry.digest = contractDigest(body)
  const { digest: __, ...root } = forged
  assert.throws(() => parseOwnerReconciliationJournal({ ...root, digest: contractDigest(root) }), /overstates evidence/u)
})

test("CP14: registered legacy CLI recovery receives exact operation status without treating copied registration as authority", async () => {
  const fx = fixture(), registration = fx.host.cliRegistration("cli-test-owner"), connected = fx.host.connectCliRecovery("cli-test-owner")
  assert.equal(connected.schema, "usl-cli-reconciler/v1"); assert.equal(connected.id, "cli-test-owner")
  const context = { attempt: "cli-attempt", intentDigest: contractDigest("intent"), planDigest: contractDigest("plan"), requestDigest: contractDigest("request"),
    action: "set", ownerId: "cli-test-owner", operation: intent.operation }
  const a = await registration.query(context, new AbortController().signal), b = await registration.query(context, new AbortController().signal)
  assert.equal(a.outcome, "APPLIED"); assert.deepEqual(b, a); assert.equal(fx.seen.length, 1)
  assert.ok(a.evidence.some(e => e.locator.startsWith("urn:usl:owner-reconciliation:")))
  await assert.rejects(registration.query({ ...context, ownerId: "different" }, new AbortController().signal), /scope mismatch/u)
  const { operation: _, ...missing } = context
  assert.equal((await registration.query(missing, new AbortController().signal)).outcome, "UNKNOWN"); assert.equal(fx.seen.length, 1)
  fx.host.revoke(); assert.equal((await registration.query(context, new AbortController().signal)).outcome, "UNKNOWN")
})
