import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Either } from "effect"
import { agentContextProfile, buildAgentContextGraph, contextPinKey, parseAgentContextModel, planAgentContextDelta } from "../src/addons/agent-context.js"
import { checkResourceGraphProfile } from "../src/domain-profile.js"
import { adaptResourceGraph, parseResourceGraph, resourceGraphJsonLd } from "../src/integrations/resource-graph.js"
import { digestSource } from "../src/language/digest.js"
const fixture = JSON.parse(readFileSync(new URL("../research/agent-context/fixture.json", import.meta.url), "utf8"))
const model = () => parseAgentContextModel(fixture.model)
const u = (name: string) => `urn:usl:agent-demo:${name}`
const receipt = () => ({ receiver: u("reviewer-run"), epoch: 3, taskId: u("task"), contextId: u("conversation"),
  pins: [contextPinKey(model().contexts[0]!.pin)], expiresAt: 200, revoked: false })

test("agent coverage, index and message queries return exact directed role tuples", () => {
  const graph = buildAgentContextGraph(model())
  assert.equal(checkResourceGraphProfile(graph, agentContextProfile).status, "CONFORMS")
  const query = (kind: string) => graph.links.filter(l => l.meaning === `urn:usl:agent-context:${kind}`).map(l => Object.fromEntries(l.participants.map(p => [p.role, p.resource])))
  assert.deepEqual(query("coverage"), [
    { assignment: u("assignment-planner"), run: u("planner-run"), atom: u("atom") },
    { assignment: u("assignment-reviewer"), run: u("reviewer-run"), atom: u("transition") },
  ])
  assert.deepEqual(query("index"), [
    { entry: u("index-0"), run: u("reviewer-run"), atom: u("atom"), context: u("context-rule") },
    { entry: u("index-1"), run: u("reviewer-run"), atom: u("atom"), context: u("context-observation") },
  ])
  assert.deepEqual(query("message"), [{ message: u("message"), sender: u("planner-run"), receiver: u("reviewer-run") }])
  const wrong = structuredClone(graph); wrong.links.find(l => l.meaning.endsWith(":coverage"))!.participants[1]!.resource = u("planner")
  assert.equal(checkResourceGraphProfile(wrong, agentContextProfile).status, "VIOLATES")
  const adapted = Either.getOrThrow(adaptResourceGraph(JSON.stringify(graph), { namespace: "agent.context", profile: agentContextProfile, metadataMode: "descriptors" }))
  assert.equal(adapted.source.adapter, "resource-graph/v2")
  assert.ok(Either.isRight(resourceGraphJsonLd(JSON.stringify(graph), { namespace: "agent.context", profile: agentContextProfile })))
})

test("delta reuses only exact live receipt pins and retains evidence in public handoff", () => {
  for (const context of model().contexts) {
    const bytes = fixture.payloads[context.id]
    assert.equal(digestSource(bytes), context.pin.digest); assert.equal(Buffer.byteLength(bytes), context.pin.bytes)
  }
  const cold = planAgentContextDelta(model(), u("message"), [], 100)
  const warm = planAgentContextDelta(model(), u("message"), [receipt()], 100)
  assert.deepEqual(cold.send.map(e => e.context), [u("context-rule"), u("context-observation")])
  assert.deepEqual(warm.send.map(e => e.context), [u("context-observation")])
  assert.deepEqual(warm.reuse.map(e => e.context), [u("context-rule")])
  assert.equal(warm.reuse[0]!.kind, "original"); assert.equal(warm.send[0]!.kind, "observation")
  assert.equal(warm.fullPayloadBytes - warm.sendPayloadBytes, model().contexts[0]!.pin.bytes)
  assert.equal(warm.authority, "NOT_GRANTED"); assert.equal(warm.status, "LOCAL_PLAN_ONLY")
  assert.equal(warm.message.state, model().messages[0]!.state)
})

test("compaction, restart, different task, expiry and revocation never inherit cache reuse", () => {
  for (const changes of [{ epoch: 2 }, { receiver: u("other-run") }, { taskId: u("other-task") },
    { contextId: u("other-context") }, { expiresAt: 100 }, { revoked: true }]) {
    const plan = planAgentContextDelta(model(), u("message"), [{ ...receipt(), ...changes }], 100)
    assert.deepEqual(plan.reuse, [], JSON.stringify(changes)); assert.equal(plan.send.length, 2)
  }
})

test("same name or bytes with changed owner, revision, source or selector is not the same context pin", () => {
  for (const changes of [{ owner: u("other-owner") }, { resource: u("other-resource") }, { revision: "v2" },
    { selector: { kind: "json-pointer" as const, value: "/value" } }, { bytes: 0 }]) {
    const changed = structuredClone(model()); Object.assign(changed.contexts[0]!.pin, changes)
    assert.equal(planAgentContextDelta(changed, u("message"), [receipt()], 100).reuse.length, 0)
  }
  const changed = structuredClone(model()); changed.contexts[0]!.pin.digest = digestSource("new bytes"); changed.contexts[0]!.pin.sourceDigest = changed.contexts[0]!.pin.digest
  assert.equal(planAgentContextDelta(changed, u("message"), [receipt()], 100).reuse.length, 0)
})

test("ambiguous identity, missing reference, wrong responsibility and fabricated summary lineage are rejected", () => {
  const attacks: Array<(m: ReturnType<typeof model>) => void> = [
    m => { m.atoms.push({ ...m.atoms[0]!, id: u("duplicate-native") }) },
    m => { m.agents[0]!.owner = u("unrelated-owner") },
    m => { m.index[0]!.context = u("missing") },
    m => { m.contexts[0]!.kind = "summary" },
    m => { m.contexts[0]!.derivedFrom = [m.contexts[1]!.id]; m.contexts[1]!.derivedFrom = [m.contexts[0]!.id] },
    m => { m.contexts[0]!.pin.selector = { kind: "json-pointer", value: "/bad~2escape" } },
    m => { m.contexts[0]!.pin.sourceDigest = digestSource("different") },
    m => { m.messages[0]!.contexts.push(m.messages[0]!.contexts[0]!) },
  ]
  for (const attack of attacks) { const m = structuredClone(model()); attack(m); assert.throws(() => parseAgentContextModel(m)) }
})

test("research findings retain primary source, version, limitation and separate proposed design", () => {
  const graph = Either.getOrThrow(parseResourceGraph(readFileSync(new URL("../research/agent-context/research.graph.json", import.meta.url), "utf8")))
  const links = graph.links.filter(l => l.meaning.endsWith(":source-finding"))
  assert.deepEqual(links.map(l => l.participants.map(p => p.resource)), ["a2a", "a2a-release", "prov", "pointer", "g-memory", "pact", "gated", "proxifield", "views"].map(id => [
    `urn:usl:agent-context-research:source:${id}`, `urn:usl:agent-context-research:finding:${id}`,
  ]).concat([["urn:usl:agent-context-research:hswm-canon", "urn:usl:agent-context-research:hswm-interpretation"]]))
  assert.equal(graph.resources.filter(r => r.metadata?.claimStatus === "AI_SOURCE_SUMMARY").every(r => typeof r.metadata?.limitation === "string"), true)
  assert.ok(Either.isRight(adaptResourceGraph(JSON.stringify(graph), { namespace: "agent.research", metadataMode: "descriptors" })))
})
