import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { inspectResourceBinding } from "../src/binding-inspection.js"
import { observeNativeBinding, prepareNativeObservation, recheckNativeObservation } from "../src/addons/native-observation.js"
import { bindOmcPlacementGraph, captureOmcPlacementCurrent, resolveOmcPlacement, type OmcPlacementExpectation } from "../src/integrations/omc-placement.js"
import { temporary } from "./fixtures.js"

const hash = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`
const payload = "portable USL memory\n"
const selected = { resource: "usl:memory:fixture", representation: "memory-current" }
const graph = {
  schema: "usl-resource-graph/v1", resources: [
    { id: selected.resource, types: ["urn:example:Memory"], locator: "https://example.invalid/old", metadata: { owner: "fixture" } },
    { id: "rule", types: ["urn:example:Rule"], locator: "https://example.invalid/rule" },
  ], meanings: [{ id: "preserves", description: "preserves explicit rule binding" }],
  links: [{ id: "bound-rule", meaning: "preserves", participants: [
    { role: "memory", resource: selected.resource }, { role: "rule", resource: "rule" },
  ] }],
}
const semantic = () => contractDigest({ ...graph, resources: graph.resources.map(({ locator: _locator, ...resource }) => resource) })
const current = (stateGeneration = 1, workspace = "bulk") => ({
  schema: "omc-usl-placement-current/v1", status: "CURRENT", stateGeneration,
  stateDigest: hash(`state-${stateGeneration}`), semanticDigest: semantic(), registrationDigest: hash("registration"),
  lastOperation: stateGeneration === 0 ? null : `move-${stateGeneration}`,
  operationDigest: stateGeneration === 0 ? null : hash(`operation-${stateGeneration}`),
  resources: [{ ...selected, relation: "working-copy", workspace, path: "memory.txt", contentDigest: hash(payload), contentBytes: Buffer.byteLength(payload) }],
  provenance: { stateSchema: "omc-placement-state/1", graphSchema: "usl-resource-graph/v1",
    bindingsSchema: "usl-resource-bindings/v1", ownerImplementationDigest: hash("owner-source") },
})
// Test fixture owner provides these independently; production must use its trusted transport.
const pins = (value: ReturnType<typeof current>): OmcPlacementExpectation => ({
  exportDigest: contractDigest(value), stateGeneration: value.stateGeneration, stateDigest: value.stateDigest,
  semanticDigest: value.semanticDigest, registrationDigest: value.registrationDigest,
  operationDigest: value.operationDigest, ownerImplementationDigest: value.provenance.ownerImplementationDigest,
})

test("OMC committed placement changes roots while retaining resource and graph meaning", async t => {
  const beforeRoot = await temporary(t), afterRoot = await temporary(t), otherComputer = await temporary(t)
  for (const root of [beforeRoot, afterRoot, otherComputer]) await writeFile(join(root, "memory.txt"), payload)
  const before = current(0, "source"), after = current(1)
  const old = await bindOmcPlacementGraph(JSON.stringify(graph), before, pins(before), [selected], { workspaces: { source: beforeRoot } })
  const moved = await bindOmcPlacementGraph(JSON.stringify(graph), after, { ...pins(after), previous: { stateGeneration: 0, stateDigest: before.stateDigest } },
    [selected], { workspaces: { bulk: afterRoot } })
  const remounted = await resolveOmcPlacement(after, pins(after), selected, { workspaces: { bulk: otherComputer } })
  assert.equal(remounted.resolved.path, join(otherComputer, "memory.txt"))
  assert.notEqual(old.graph.resources[0]!.locator, moved.graph.resources[0]!.locator)
  assert.deepEqual(old.graph.links, moved.graph.links)
  assert.deepEqual(old.graph.meanings, moved.graph.meanings)
  assert.deepEqual(moved.graph.resources[1], graph.resources[1])
  assert.equal(moved.graph.resources[0]!.id, selected.resource)
  assert.equal(remounted.resolved.expectedDigest, hash(payload))
  assert.equal(remounted.placementReceipt.contentVerification, "NOT_PERFORMED")
  assert.equal(remounted.placementReceipt.access, "NOT_GRANTED")
  assert.notEqual(old.receipt.digest, moved.receipt.digest)
})

test("OMC pins reject stale state, forks, owner/registration/meaning drift and row-only tampering", () => {
  const value = current(), expected = pins(value)
  for (const field of ["stateDigest", "semanticDigest", "registrationDigest", "operationDigest", "ownerImplementationDigest", "exportDigest"] as const) {
    assert.throws(() => captureOmcPlacementCurrent(value, { ...expected, [field]: hash("different") }), /mismatch/)
  }
  assert.throws(() => captureOmcPlacementCurrent(value, { ...expected, stateGeneration: 2 }), /stateGeneration mismatch/)
  assert.throws(() => captureOmcPlacementCurrent(value, { ...expected, previous: { stateGeneration: 2, stateDigest: hash("later") } }), /rollback/)
  assert.throws(() => captureOmcPlacementCurrent(value, { ...expected, previous: { stateGeneration: 1, stateDigest: hash("fork") } }), /fork/)
  const tampered = structuredClone(value)
  tampered.resources[0]!.path = "different.txt"
  assert.throws(() => captureOmcPlacementCurrent(tampered, expected), /export digest mismatch/)
  const malformed = current(0)
  malformed.operationDigest = hash("uncommitted")
  assert.throws(() => captureOmcPlacementCurrent(malformed, pins(malformed)), /operation\/generation/)
  const incomplete = current()
  incomplete.lastOperation = null
  assert.throws(() => captureOmcPlacementCurrent(incomplete, pins(incomplete)), /operation\/generation/)
})

test("OMC contracts reject malformed fields, injected authority, duplicate identities and unsafe paths", () => {
  const mutations: Array<(value: ReturnType<typeof current>) => void> = [
    value => { value.stateGeneration = Number.MAX_SAFE_INTEGER + 1 },
    value => { value.resources[0]!.contentBytes = -1 },
    value => { value.resources[0]!.contentBytes = 64 * 1024 * 1024 + 1 },
    value => { value.resources[0]!.path = "../escape" },
    value => { value.resources[0]!.path = "." },
    value => { value.resources[0]!.path = "/absolute" },
    value => { value.resources[0]!.relation = "snapshot" },
    value => { value.resources.push({ ...value.resources[0]! }) },
    value => { Object.assign(value, { authorized: true }) },
    value => { Object.assign(value.resources[0]!, { access: "GRANTED" }) },
  ]
  for (const mutate of mutations) {
    const value = current(); mutate(value)
    assert.throws(() => captureOmcPlacementCurrent(value, pins(value)))
  }
  let getterCalls = 0
  const value = current()
  const accessor = { ...value, get resources() { getterCalls++; return value.resources } }
  assert.throws(() => captureOmcPlacementCurrent(accessor, pins(value)), /accessors/)
  assert.equal(getterCalls, 0)
  assert.throws(() => captureOmcPlacementCurrent(Object.create(value), pins(value)), /plain JSON/)
  assert.throws(() => captureOmcPlacementCurrent({ ...value, extra: "x".repeat(1024 * 1024) }, pins(value)), /byte budget/)
  const captured = captureOmcPlacementCurrent(value, pins(value))
  value.resources[0]!.path = "mutated"
  assert.equal(captured.current.resources[0]!.path, "memory.txt")
  assert.ok(Object.isFrozen(captured.current.resources[0]))
})

test("OMC requires explicit registered identity/root and keeps symlink and graph boundaries", async t => {
  const root = await temporary(t), outside = await temporary(t), value = current(), expected = pins(value)
  await writeFile(join(outside, "memory.txt"), payload)
  await symlink(join(outside, "memory.txt"), join(root, "memory.txt"))
  await assert.rejects(resolveOmcPlacement(value, expected, selected, { workspaces: {} }), /not registered/)
  await assert.rejects(resolveOmcPlacement(value, expected, { ...selected, representation: "unknown" }, { workspaces: { bulk: root } }), /unknown/)
  await assert.rejects(resolveOmcPlacement(value, expected, { resource: selected.resource } as never, { workspaces: { bulk: root } }))
  await assert.rejects(resolveOmcPlacement(value, expected, selected, { workspaces: { bulk: root } }), /escape|outside/)
  const changed = structuredClone(graph)
  changed.meanings[0]!.description = "different rule meaning"
  await assert.rejects(bindOmcPlacementGraph(JSON.stringify(changed), value, expected, [selected], { workspaces: { bulk: outside } }), /semantic digest/)
  await assert.rejects(bindOmcPlacementGraph(JSON.stringify(graph), value, expected, [], { workspaces: { bulk: outside } }))
})

test("OMC resolution snapshots callers and does not misreport stale content as verified", async t => {
  const root = await temporary(t), value = current(), expected = pins(value)
  await writeFile(join(root, "memory.txt"), "bytes changed after placement")
  const chosen = { ...selected }, options = { workspaces: { bulk: root } }
  const captured = captureOmcPlacementCurrent(value, expected)
  const pending = resolveOmcPlacement(value, expected, chosen, options)
  chosen.resource = "rule"; value.resources[0]!.path = "elsewhere"; options.workspaces.bulk = "/unregistered"
  const resolved = await pending
  assert.equal(resolved.resolved.path, join(root, "memory.txt"))
  assert.equal(resolved.placementReceipt.contentVerification, "NOT_PERFORMED")
  assert.notEqual(hash(await readFile(resolved.resolved.path!, "utf8")), resolved.resolved.expectedDigest)
  const observation = await inspectResourceBinding(captured.bindings, selected, { workspaces: { bulk: root }, maxBytes: 1024 })
  assert.equal(observation.content.pinStatus, "MISMATCH")
})

test("storage symlink cutover holds old consumers until an owner-pinned physical placement is captured", async t => {
  const source = await temporary(t), bulk = await temporary(t)
  await writeFile(join(source, "memory.txt"), payload)
  const before = current(0, "source"), beforePins = pins(before)
  const old = captureOmcPlacementCurrent(before, beforePins)
  const prepared = await prepareNativeObservation(old.bindings, selected, { workspaces: { source }, maxBytes: 1024 })
  assert.equal(prepared.report.status, "PASS")
  assert.equal(prepared.report.content.pinStatus, "MATCH")

  // Model a completed storage-tier cutover, which alone does not publish an OMC generation.
  await writeFile(join(bulk, "memory.txt"), payload)
  await rm(join(source, "memory.txt"))
  await symlink(join(bulk, "memory.txt"), join(source, "memory.txt"))
  const stale = await recheckNativeObservation(prepared)
  assert.equal(stale.status, "HOLD")
  assert.ok(stale.reasons.includes("LOCAL_CONTENT_UNAVAILABLE"))
  assert.ok(stale.reasons.includes("PREPARED_OBSERVATION_STALE"))
  await assert.rejects(resolveOmcPlacement(before, beforePins, selected, { workspaces: { source } }), /escape|outside/)

  // The fixture owner explicitly publishes the new location; this is not an automatic bridge.
  const after = current(1, "bulk")
  const nextPins = { ...pins(after), previous: { stateGeneration: before.stateGeneration, stateDigest: before.stateDigest } }
  const fresh = captureOmcPlacementCurrent(after, nextPins)
  const resolved = await resolveOmcPlacement(after, nextPins, selected, { workspaces: { bulk } })
  assert.equal(resolved.resolved.path, join(bulk, "memory.txt"))
  const observed = await observeNativeBinding(fresh.bindings, selected, { workspaces: { bulk }, maxBytes: 1024 })
  assert.equal(observed.status, "PASS")
  assert.deepEqual(observed.selection, prepared.report.selection)
  assert.equal(observed.content.pinStatus, "MATCH")
  assert.equal(observed.content.digest, prepared.report.content.digest)
  assert.equal(observed.capabilities.authority, "NOT_GRANTED")
  assert.throws(() => captureOmcPlacementCurrent(before, {
    ...beforePins, previous: { stateGeneration: after.stateGeneration, stateDigest: after.stateDigest },
  }), /rollback/)
})
