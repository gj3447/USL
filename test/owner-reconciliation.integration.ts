/** Explicit local owner read-only integration. Requires an ignored, host-selected registration file. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createOwnerReconciliationHistory, createOwnerReconciliationHost, createOwnerReconciliationProfile, type OwnerStatusQuery } from "../src/addons/owner-reconciliation.js"
import { createStorageGuardReconciliationOwner } from "../src/addons/storage-guard-reconciliation.js"

const registrationPath = process.env.USL_OWNER_RECONCILIATION_REGISTRATION
if (!registrationPath) throw new Error("explicit private owner registration file is required")
const config = JSON.parse(await readFile(registrationPath, "utf8")), adapter = await createStorageGuardReconciliationOwner(config)
const selected = await adapter.reference(config.runIds[0], new AbortController().signal), now = Date.now()
const history = createOwnerReconciliationHistory({ schema: "usl-owner-history-input/v1", id: "urn:usl:integration:managed-run-history", ownerId: selected.ownerId,
  action: selected.action, resourceId: selected.resourceId, format: "OWNER_OPERATION_RECORD", document: { intent: selected.intent, receipt: selected.receipt },
  sourceLocator: selected.sourceLocator, recordedAt: selected.recordedAt })
const profile = createOwnerReconciliationProfile({ schema: "usl-owner-reconciliation-profile/v1", id: "urn:usl:integration:managed-run-profile", version: 1,
  ownerId: selected.ownerId, scopeDigest: config.scopeDigest, validFrom: new Date(now - 1000).toISOString(), validUntil: new Date(now + 30_000).toISOString(),
  allowed: [{ operation: selected.intent.operation, action: selected.action, resourceId: selected.resourceId, effectDomain: selected.effectDomain }],
  statusLookup: "TERMINAL_OPERATION_STATUS", idempotency: { mode: "UNSUPPORTED", scopeDigest: null, namespace: null }, conditionalUpdate: { mode: "UNSUPPORTED", scopeDigest: null } })
let calls = 0
const host = createOwnerReconciliationHost({ profile }, { query: async (q, signal) => { calls++; return adapter.query(q, signal) } })
const request = { schema: "usl-owner-reconciliation-request/v1", id: "urn:usl:integration:managed-run-query", profileDigest: profile.digest,
  scopeDigest: config.scopeDigest, expectedHistoricalDigest: history.digest, expectedStateDigest: null }

test("CP14 real owner: canonical managed-run ledger and actual systemd scope agree on completed lifecycle", async () => {
  const before = JSON.stringify(history), result = await host.reconcile(history, request)
  assert.equal(result.status, "OBSERVED", JSON.stringify(result.reasons))
  assert.equal(result.observation?.data.kind, "OBSERVATION")
  if (result.observation?.data.kind === "OBSERVATION") {
    assert.equal(result.observation.data.outcome, "APPLIED"); assert.ok(result.observation.data.currentState?.digest)
    assert.equal(result.observation.data.currentState?.ownerTokenDigest, null)
  }
  assert.equal(calls, 1); assert.equal(JSON.stringify(history), before)
  assert.equal(adapter.descriptor.businessEffects, "NOT_EVALUATED"); assert.equal(adapter.descriptor.conditionalUpdate, "UNSUPPORTED")
  assert.equal(selected.intent.meaning, "DERIVED_OWNER_REFERENCE"); assert.equal(result.ownerMutationsRequested, 0)
  assert.equal(JSON.stringify(host.snapshotJournal()).includes(config.receiptDirectory), false)
})

test("CP14 real owner: semantic operation tampering and out-of-scope run cannot read a different owner record", async () => {
  const context: OwnerStatusQuery = { schema: "usl-owner-status-query/v1", requestId: request.id, profileDigest: profile.digest, ownerId: selected.ownerId,
    scopeDigest: config.scopeDigest, operation: selected.intent.operation, action: selected.action, resourceId: selected.resourceId, effectDomain: selected.effectDomain, historicalDigest: history.digest }
  await assert.rejects(adapter.query({ ...context, operation: { ...context.operation, semanticDigest: contractDigest("different") } }, new AbortController().signal), /meaning changed/u)
  await assert.rejects(adapter.query({ ...context, operation: { ...context.operation, key: "0".repeat(32) } }, new AbortController().signal), /outside registered scope/u)
  host.revoke(); assert.equal((await host.reconcile(history, { ...request, id: "urn:usl:integration:revoked" })).status, "HOLD"); assert.equal(calls, 1)
})
