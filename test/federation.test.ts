import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect, Either } from "effect"
import { connectUsl } from "../src/adapters.js"
import { adaptFederatedGraph, federationBridgeIdentity, federationIdentity, type FederationInput } from "../src/integrations/federation.js"
import { adaptPropertyGraph } from "../src/integrations/property-graph.js"
import { digestSource, planDigest } from "../src/language/digest.js"
import { agentContext, type AgentContext } from "../src/language/navigation.js"
import { resourceDescriptorId } from "../src/integrations/resource-graph.js"

const propertyGraph = (host: string) => JSON.stringify({ nodes: [
  { uid: "same", properties: { locator: `https://${host}.invalid/input` } },
  { uid: "result", properties: { locator: `https://${host}.invalid/result` } },
], relations: [{ uid: "shared-edge", from_uid: "same", to_uid: "result", type: "PREPARES",
  properties: { description: `${host} owner declaration`, participants: [{ role: "input", uid: "same" }, { role: "output", uid: "result" }] } }] })
const resourceGraph = JSON.stringify({ schema: "usl-resource-graph/v1", resources: [
  { id: "artifact", types: ["urn:test:Artifact"], locator: "file://fixture/omc/artifact", metadata: { revision: "v1" } },
], meanings: [], links: [], provenance: { sources: ["artifact"] } })
const input = (): FederationInput => ({ schema: "usl-federation/v1", namespace: "ecosystem.test", members: [
  { id: "hoh", format: "property-graph", source: propertyGraph("hoh") },
  { id: "great_flow", format: "property-graph", source: propertyGraph("great-flow") },
  { id: "omc", format: "resource-graph", source: resourceGraph },
], bridges: [{ id: "request-context-plan", description: "Caller-selected readonly integration scenario", participants: [
  { role: "request", member: "hoh", resource: "result" },
  { role: "context", member: "great_flow", resource: "same" },
  { role: "candidate", member: "omc", resource: "artifact" },
] }] })
const adapt = (value: unknown) => Either.getOrThrowWith(adaptFederatedGraph(JSON.stringify(value)), error => error)

test("federation preserves distinct owner IDs, native roles and exact source identity", () => {
  const value = input(), graph = adapt(value)
  assert.equal(graph.source.adapter, "federation/v1")
  assert.equal(graph.source.digest, digestSource(JSON.stringify(value)))
  assert.notEqual(graph.identities.resources[federationIdentity("hoh", "same")], graph.identities.resources[federationIdentity("great_flow", "same")])
  assert.equal(graph.plan.resources.length, 5)
  const hoh = graph.plan.links.find(link => link.name === graph.identities.links[federationIdentity("hoh", "shared-edge")])!
  assert.deepEqual(hoh.participants.map(participant => participant.role), ["input", "output"])
  const native = Either.getOrThrow(adaptPropertyGraph(propertyGraph("hoh"), { namespace: "ecosystem.test" }))
  assert.equal(graph.plan.meanings.find(meaning => meaning.name === hoh.meaning)?.description, native.plan.meanings[0]?.description)
  const bridge = graph.plan.links.find(link => link.name === graph.identities.links[federationBridgeIdentity("request-context-plan")])!
  const meaning = JSON.parse(graph.plan.meanings.find(row => row.name === bridge.meaning)!.description)
  assert.equal(meaning.executionAuthority, "NOT_GRANTED")
  assert.equal(meaning.semanticTruth, "NOT_EVALUATED")
  assert.ok(Object.isFrozen(graph.plan.links))
})

test("federation enables explicitly bridged bounded context with deny-all observation", async () => {
  let reads = 0, resolutions = 0
  const usl = connectUsl({ read: () => { reads++; return Effect.succeed(JSON.stringify(input())) }, adapt: adaptFederatedGraph,
    policy: { allowedLocators: [], maxResources: 8, maxInputBytes: 1024 * 1024, maxOutputBytes: 1024 * 1024,
      resolvers: { resolve: () => { resolutions++; return Effect.die("deny-all must not resolve") } } } })
  const context = await Effect.runPromise(usl.context(undefined, { focus: federationIdentity("hoh", "result"), target: federationIdentity("omc", "artifact"), maxHops: 1 }))
  const result = context.result as AgentContext
  assert.equal(result.target?.status, "FOUND")
  assert.equal(result.target?.path?.steps.length, 1)
  const observation = await Effect.runPromise(usl.observe(undefined, { links: [federationBridgeIdentity("request-context-plan")] }))
  assert.equal(reads, 2)
  assert.equal(resolutions, 0)
  assert.equal(observation.result.resources.length, 3)
  assert.ok(observation.result.resources.every(row => row.status === "DENIED"))
  assert.equal(observation.result.semanticTruth, "NOT_EVALUATED")
})

test("federation never invents cross-owner links and preserves identity across locator moves", () => {
  const value = input(), graph = adapt(value)
  const separate = adapt({ ...value, bridges: [] })
  assert.equal(separate.plan.links.length + 1, graph.plan.links.length)
  assert.equal(Either.getOrThrow(agentContext(separate.plan, {
    focus: separate.identities.resources[federationIdentity("hoh", "result")]!,
    target: separate.identities.resources[federationIdentity("omc", "artifact")]!,
  })).target?.status, "NOT_FOUND_IN_SCOPE")
  const moved = structuredClone(value)
  moved.members[2]!.source = resourceGraph.replace("file://fixture/omc/artifact", "file://other-machine/new-root/artifact")
  const relocated = adapt(moved)
  assert.deepEqual(relocated.identities, graph.identities)
  assert.notEqual(relocated.source.digest, graph.source.digest)
  assert.notEqual(planDigest(relocated.plan), planDigest(graph.plan))
  assert.deepEqual(relocated.plan.links, graph.plan.links)
  assert.deepEqual(relocated.plan.meanings, graph.plan.meanings)
  const reordered = adapt({ ...value, members: [...value.members].reverse() })
  assert.equal(planDigest(reordered.plan), planDigest(graph.plan))
  assert.notEqual(reordered.source.digest, graph.source.digest)
})

test("explicit selection retains whole links and unary metadata with source-bound scope", () => {
  const value = input(), complete = adapt(value)
  const selectedIds = [federationBridgeIdentity("request-context-plan"), federationIdentity("omc", resourceDescriptorId("artifact"))]
  const scopedInput = { ...value, selection: { links: selectedIds } }, scoped = adapt(scopedInput)
  assert.equal(scoped.plan.resources.length, 3)
  assert.equal(scoped.plan.links.length, 2)
  assert.equal(scoped.plan.meanings.length, 2)
  assert.deepEqual(scoped.plan.links, complete.plan.links.filter(link => selectedIds.some(id => complete.identities.links[id] === link.name)))
  assert.deepEqual(Object.keys(scoped.identities.links).sort(), [...selectedIds].sort())
  assert.equal(scoped.source.digest, digestSource(JSON.stringify(scopedInput)))
  assert.notEqual(scoped.source.digest, complete.source.digest)
  assert.notEqual(planDigest(scoped.plan), planDigest(complete.plan))
  for (const links of [[], ["unknown"], [selectedIds[0], selectedIds[0]]]) {
    assert.ok(Either.isLeft(adaptFederatedGraph(JSON.stringify({ ...value, selection: { links } }))))
  }
  // Selecting one valid edge cannot conceal an invalid, unselected owner graph.
  assert.ok(Either.isLeft(adaptFederatedGraph(JSON.stringify({ ...scopedInput,
    members: [...value.members, { id: "broken", format: "property-graph", source: "{}" }],
  }))))
})

test("federation rejects ambiguous, missing, malformed and over-budget owner inputs", () => {
  const value = input()
  const invalid = [
    { ...value, members: [...value.members, value.members[0]] },
    { ...value, members: [{ ...value.members[2], kgSource: "unexpected" }] },
    { ...value, authority: "GRANTED" },
    { ...value, bridges: [value.bridges![0], value.bridges![0]] },
    { ...value, bridges: [{ ...value.bridges![0], participants: [{ role: "source", member: "missing", resource: "artifact" }, { role: "target", member: "hoh", resource: "same" }] }] },
    { ...value, bridges: [{ ...value.bridges![0], participants: [{ role: "source", member: "hoh", resource: "same" }, { role: "source", member: "omc", resource: "artifact" }] }] },
    { ...value, bridges: [{ ...value.bridges![0], participants: [{ role: "source", member: "hoh", resource: "same" }, { role: "target", member: "hoh", resource: "result" }] }] },
    { ...value, members: [{ ...value.members[0], source: "{}" }] },
  ]
  for (const candidate of invalid) assert.ok(Either.isLeft(adaptFederatedGraph(JSON.stringify(candidate))))
  assert.ok(Either.isLeft(adaptFederatedGraph(" ".repeat(1024 * 1024 + 1))))
  assert.throws(() => federationIdentity("$bridge", "spoof"))
  assert.notEqual(federationIdentity("a", "b,c"), federationIdentity("a.b", "c"))
})
