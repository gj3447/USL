import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createOmcWorkspaceConsumer, type OmcWorkspaceExpectation } from "../src/integrations/omc-workspace.js"
import { temporary } from "./fixtures.js"

const hash = (value: string | Uint8Array) => `sha256:${createHash("sha256").update(value).digest("hex")}`
const selection = { resource: "usl:memory:closed", representation: "closed_policy" }
const bindings = (payload: string) => ({ schema: "usl-resource-bindings/v1" as const, resources: [{ id: selection.resource, representations: [{
  id: selection.representation, kind: "workspace" as const, relation: "working-copy" as const, workspace: "bulk", path: "policy.json", digest: hash(payload),
}]}] })
const current = (physicalRoot: string, stateGeneration = 1, suffix = "one") => ({
  schema: "omc-usl-workspace-current/v1", status: "CURRENT", stateGeneration, stateDigest: hash(`state-${suffix}`),
  semanticDigest: hash("semantic"), registrationDigest: hash("registration"), lastOperation: `move-${suffix}`,
  operationDigest: hash(`operation-${suffix}`), workspace: "bulk", resourceId: "storage:fixture", physicalRoot,
  directoryProof: { digest: hash(`directory-${suffix}`) }, pointerGeneration: stateGeneration, pointerDigest: hash(`pointer-${suffix}`), eventDigest: hash(`event-${suffix}`),
  provenance: { ownerImplementationDigest: hash("owner") },
})
const expected = (value: ReturnType<typeof current>, previous?: { stateGeneration: number; stateDigest: string }): OmcWorkspaceExpectation => ({
  exportDigest: contractDigest(value), stateGeneration: value.stateGeneration, stateDigest: value.stateDigest,
  semanticDigest: value.semanticDigest, registrationDigest: value.registrationDigest, ownerImplementationDigest: value.provenance.ownerImplementationDigest,
  operationDigest: value.operationDigest, ...(previous === undefined ? {} : { previous }),
})

test("workspace-current returns copied verified bytes after an owner-pinned root cutover", async t => {
  const base = await temporary(t), first = join(base, "first"), second = join(base, "second"), payload = "closed policy\n"
  await mkdir(first); await mkdir(second); await writeFile(join(first, "policy.json"), payload); await writeFile(join(second, "policy.json"), payload)
  let active = current(first, 1, "one")
  const consumer = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: active, expectation: expected(active) }), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  const initial = await consumer.read()
  assert.equal(initial.status, "PASS")
  assert.notEqual(initial.bytes, Buffer.from(payload), "result is a caller-owned copy")
  assert.equal(initial.bytes.toString("utf8"), payload)
  active = current(second, 2, "two")
  const moved = await consumer.read()
  assert.equal(moved.status, "PASS")
  assert.equal(moved.checkpoint.stateGeneration, 2)
  assert.equal(moved.contentDigest, hash(payload))
})

test("workspace-current holds on owner drift and does not return a stale prior snapshot", async t => {
  const base = await temporary(t), root = join(base, "root"), payload = "closed policy\n"
  await mkdir(root); await writeFile(join(root, "policy.json"), payload)
  const one = current(root, 1, "one"), two = current(root, 2, "two")
  let reads = 0
  const consumer = createOmcWorkspaceConsumer({ fetchCurrent: async () => {
    reads++
    const value = reads === 1 ? one : two
    return { current: value, expectation: expected(value) }
  }, bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await consumer.read(), { status: "HOLD", reason: "OWNER_CURRENT_DRIFT" })
})

test("workspace-current rejects symlink, directory, excessive and mismatched selected content", async t => {
  const base = await temporary(t), root = join(base, "root"), outside = await temporary(t), payload = "closed policy\n"
  await mkdir(root); await writeFile(join(outside, "policy.json"), payload)
  await symlink(outside, join(base, "linked-root"))
  const throughLink = current(join(base, "linked-root"))
  const linked = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: throughLink, expectation: expected(throughLink) }), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await linked.read(), { status: "HOLD", reason: "ROOT_SYMLINK" })
  await mkdir(join(root, "nested")); await symlink(outside, join(root, "nested", "linked"))
  const nestedBindings = { schema: "usl-resource-bindings/v1" as const, resources: [{ id: selection.resource, representations: [{
    id: selection.representation, kind: "workspace" as const, relation: "working-copy" as const, workspace: "bulk", path: "nested/linked/policy.json", digest: hash(payload),
  }]}] }
  const nested = current(root)
  const nestedLink = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: nested, expectation: expected(nested) }), bindings: nestedBindings, selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await nestedLink.read(), { status: "HOLD", reason: "LOCAL_ENTRY_SYMLINK" })
  await writeFile(join(root, "policy.json"), "mismatch")
  const mismatch = current(root)
  const wrong = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: mismatch, expectation: expected(mismatch) }), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await wrong.read(), { status: "HOLD", reason: "CONTENT_PIN_MISMATCH" })
  await writeFile(join(root, "policy.json"), "x".repeat(9))
  const large = current(root)
  const bounded = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: large, expectation: expected(large) }), bindings: bindings("x".repeat(9)), selection, ownerResourceId: "storage:fixture", allowedRoots: [base], maxBytes: 8 })
  assert.deepEqual(await bounded.read(), { status: "HOLD", reason: "CONTENT_EXCEEDS_BUDGET" })
  await mkdir(join(root, "directory"))
  const directoryBindings = { schema: "usl-resource-bindings/v1" as const, resources: [{ id: selection.resource, representations: [{
    id: selection.representation, kind: "workspace" as const, relation: "working-copy" as const, workspace: "bulk", path: "directory", digest: hash(payload),
  }]}] }
  const directory = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: large, expectation: expected(large) }), bindings: directoryBindings, selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await directory.read(), { status: "HOLD", reason: "LOCAL_ENTRY_NOT_FILE" })
})

test("workspace-current rejects independent pin mismatch and a prior generation rollback", async t => {
  const base = await temporary(t), root = join(base, "root"), payload = "closed policy\n"
  await mkdir(root); await writeFile(join(root, "policy.json"), payload)
  const value = current(root)
  const badPin = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: value, expectation: { ...expected(value), exportDigest: hash("untrusted") } }), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await badPin.read(), { status: "HOLD", reason: "OWNER_PIN_MISMATCH" })
  const rollback = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: value, expectation: { ...expected(value), previous: { stateGeneration: 2, stateDigest: hash("later") } } }), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  assert.deepEqual(await rollback.read(), { status: "HOLD", reason: "OWNER_ROLLBACK" })
  assert.throws(() => createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: value, expectation: expected(value) }), bindings: bindings(payload), selection: { resource: selection.resource } as never, ownerResourceId: "storage:fixture", allowedRoots: [base] }), /explicit representation/)
})

test("one owner storage mapping can refresh distinct child resources below the same physical root", async t => {
  const base = await temporary(t), root = join(base, "root"), alpha = "alpha\n", beta = "beta\n"
  await mkdir(root); await writeFile(join(root, "alpha.json"), alpha); await writeFile(join(root, "beta.json"), beta)
  const value = current(root)
  const shared = { schema: "usl-resource-bindings/v1" as const, resources: [
    { id: "usl:child:alpha", representations: [{ id: "alpha", kind: "workspace" as const, relation: "working-copy" as const, workspace: "bulk", path: "alpha.json", digest: hash(alpha) }] },
    { id: "usl:child:beta", representations: [{ id: "beta", kind: "workspace" as const, relation: "working-copy" as const, workspace: "bulk", path: "beta.json", digest: hash(beta) }] },
  ] }
  const fetchCurrent = async () => ({ current: value, expectation: expected(value) })
  const alphaConsumer = createOmcWorkspaceConsumer({ fetchCurrent, bindings: shared, selection: { resource: "usl:child:alpha", representation: "alpha" }, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  const betaConsumer = createOmcWorkspaceConsumer({ fetchCurrent, bindings: shared, selection: { resource: "usl:child:beta", representation: "beta" }, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  const [alphaResult, betaResult] = await Promise.all([alphaConsumer.read(), betaConsumer.read()])
  assert.equal(alphaResult.status, "PASS"); assert.equal(betaResult.status, "PASS")
  if (alphaResult.status === "PASS") assert.equal(alphaResult.bytes.toString(), alpha)
  if (betaResult.status === "PASS") assert.equal(betaResult.bytes.toString(), beta)
})

test("workspace-current rejects a registered base reached through an ancestor symlink and bounds owner fetch", async t => {
  const realParent = await temporary(t), linkParent = join(await temporary(t), "alias"), root = join(realParent, "root"), payload = "closed policy\n"
  await mkdir(root); await writeFile(join(root, "policy.json"), payload); await symlink(realParent, linkParent)
  const value = current(root)
  const throughAncestor = createOmcWorkspaceConsumer({ fetchCurrent: async () => ({ current: value, expectation: expected(value) }), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [join(linkParent)] })
  assert.deepEqual(await throughAncestor.read(), { status: "HOLD", reason: "ROOT_SYMLINK" })
  const delayed = createOmcWorkspaceConsumer({ fetchCurrent: async signal => await new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })), bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [realParent], timeoutMs: 1 })
  assert.deepEqual(await delayed.read(), { status: "HOLD", reason: "OWNER_CURRENT_TIMEOUT" })
})

test("workspace-current bounds serialized pending reads and reuses a released slot", async t => {
  const base = await temporary(t), root = join(base, "root"), payload = "closed policy\n"
  await mkdir(root); await writeFile(join(root, "policy.json"), payload)
  const value = current(root)
  let calls = 0, release: (() => void) | undefined, started: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  const firstFetch = new Promise<void>(resolve => { started = resolve })
  const consumer = createOmcWorkspaceConsumer({ fetchCurrent: async () => {
    calls++
    if (calls === 1) { started?.(); await gate }
    return { current: value, expectation: expected(value) }
  }, bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base] })
  const first = consumer.read()
  await firstFetch
  const queued = Array.from({ length: 7 }, () => consumer.read())
  assert.deepEqual(await consumer.read(), { status: "HOLD", reason: "CONSUMER_BUSY" })
  assert.equal(calls, 1, "overflow must not invoke the owner")
  release?.()
  for (const result of await Promise.all([first, ...queued])) assert.equal(result.status, "PASS")
  assert.equal((await consumer.read()).status, "PASS", "a completed read releases its queue slot")
})

test("timed-out uncooperative owner retains its execution slot until actual settlement", async t => {
  const base = await temporary(t), root = join(base, "root"), payload = "closed policy\n"
  await mkdir(root); await writeFile(join(root, "policy.json"), payload)
  const value = current(root)
  let calls = 0, release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  const consumer = createOmcWorkspaceConsumer({ fetchCurrent: async () => {
    if (++calls === 1) await gate // Deliberately ignores AbortSignal.
    return { current: value, expectation: expected(value) }
  }, bindings: bindings(payload), selection, ownerResourceId: "storage:fixture", allowedRoots: [base], timeoutMs: 10 })
  try {
    assert.deepEqual(await consumer.read(), { status: "HOLD", reason: "OWNER_CURRENT_TIMEOUT" })
    for (let i = 0; i < 12; i++) assert.deepEqual(await consumer.read(), { status: "HOLD", reason: "CONSUMER_BUSY" })
    assert.equal(calls, 1, "a timed-out producer must not overlap the next producer")
  } finally { release?.() }
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal((await consumer.read()).status, "PASS", "a settled late result releases the slot, without using its stale bytes")
  assert.equal(calls, 3, "fresh before/after owner observations are both required")
})
