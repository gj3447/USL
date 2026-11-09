import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { temporary } from "./fixtures.js"
import { contractDigest } from "../src/contract-core.js"
import { inspectCliAttempt } from "../src/cli-recovery.js"
import { createOwnerReconciliationHost, createOwnerReconciliationProfile } from "../src/addons/owner-reconciliation.js"

const at = "2026-11-09T00:00:00.000Z", ownerId = "urn:test:recovery-owner", resourceId = "urn:test:recovery-resource", scopeDigest = contractDigest("read scope")
const operation = { namespace: "registered-owner", key: "recovery-operation", semanticDigest: contractDigest("meaning") }
async function fixture(t: Parameters<typeof temporary>[0], unsupported = false) {
  const directory = await temporary(t), hostDigest = contractDigest("host"), bindingsDigest = contractDigest("bindings")
  const planBody = { schema: "usl-cli-plan/v1", status: "READY", action: "registered.action", hostDigest, bindingsDigest, requestDigest: contractDigest("request") }
  const plan = { ...planBody, planDigest: contractDigest(planBody) }
  const body = { schema: "usl-cli-intent/v1", attempt: "recovery-attempt", startedAt: at, plan, operation, status: "ATTEMPTING", recovery: "RECONCILE_WITH_OWNER; NEVER_AUTOMATICALLY_RETRY" }
  const intent = { ...body, intentDigest: contractDigest(body) }, bytes = JSON.stringify(intent)
  await writeFile(join(directory, "intent.json"), bytes)
  const profile = createOwnerReconciliationProfile({ schema: "usl-owner-reconciliation-profile/v1", id: "urn:test:recovery-profile", version: 1, ownerId, scopeDigest,
    validFrom: at, validUntil: "2026-11-09T00:01:00.000Z", allowed: [{ operation, action: plan.action, resourceId, effectDomain: "FAKE_OWNER_TEST" }],
    statusLookup: unsupported ? "UNSUPPORTED" : "TERMINAL_OPERATION_STATUS", idempotency: { mode: "UNSUPPORTED", scopeDigest: null, namespace: null }, conditionalUpdate: { mode: "UNSUPPORTED", scopeDigest: null },
    cliBindings: [{ id: "registered-test-owner", action: plan.action, resourceId, hostDigest, bindingsDigest }] })
  let queries = 0
  const host = createOwnerReconciliationHost({ profile }, { wallNow: () => Date.parse(at), monotonicNow: () => 0, query: async context => {
    queries++; assert.deepEqual(context.operation, operation)
    return { schema: "usl-owner-status-observation/v1", ownerId, scopeDigest, effectDomain: "FAKE_OWNER_TEST", operation, outcome: "APPLIED", terminal: true, observedAt: at,
      state: { resourceId, projection: { value: "owner current state" }, token: null }, evidence: [{ kind: "OWNER_STATUS", locator: "urn:test:owner-operation", digest: contractDigest("observed") }] }
  } })
  return { directory, host, bytes, queries: () => queries }
}

test("CP14 recovery bridge: real receipt IO appends reconciliation once without altering historical intent", async t => {
  const fx = await fixture(t), inspected = await inspectCliAttempt(fx.directory), reconciler = fx.host.connectCliRecovery("registered-test-owner")
  assert.equal(inspected.status, "UNKNOWN")
  const result = await reconciler.reconcile(fx.directory, { expectedInspectionDigest: inspected.inspectionDigest })
  assert.equal(result.status, "RECORDED")
  const after = await inspectCliAttempt(fx.directory)
  assert.equal(after.reconciliation?.externalOutcome, "APPLIED"); assert.equal(after.recoveryLock, true)
  assert.equal(await readFile(join(fx.directory, "intent.json"), "utf8"), fx.bytes)
  assert.equal(fx.queries(), 1); assert.equal(fx.host.snapshotJournal().entries.length, 2)
  await assert.rejects(reconciler.reconcile(fx.directory, { expectedInspectionDigest: after.inspectionDigest }))
  assert.equal(fx.queries(), 1)
})

test("CP14 recovery bridge: unsupported owner records UNKNOWN with zero owner calls and no inferred retry", async t => {
  const fx = await fixture(t, true), inspected = await inspectCliAttempt(fx.directory), reconciler = fx.host.connectCliRecovery("registered-test-owner")
  const result = await reconciler.reconcile(fx.directory, { expectedInspectionDigest: inspected.inspectionDigest })
  assert.equal(result.status, "RECORDED")
  const after = await inspectCliAttempt(fx.directory)
  assert.equal(after.reconciliation?.externalOutcome, "UNKNOWN"); assert.equal(after.recoveryLock, true); assert.equal(fx.queries(), 0)
  assert.equal(await readFile(join(fx.directory, "intent.json"), "utf8"), fx.bytes)
  await assert.rejects(reconciler.reconcile(fx.directory, { expectedInspectionDigest: after.inspectionDigest }))
})
