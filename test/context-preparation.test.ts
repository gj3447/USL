import { test } from "node:test"
import assert from "node:assert/strict"
import { Either } from "effect"
import { preparePropertyContextGraph, prepareResourceContextGraph } from "../src/addons/context-preparation.js"
import { adaptResourceGraph } from "../src/integrations/resource-graph.js"
import { digestSource } from "../src/language/digest.js"

const profile = (overrides: Record<string, unknown> = {}) => ({
  schema: "usl-domain-profile/v1", id: "urn:test:context-profile", version: "1", closedMeanings: true,
  meanings: [{ id: "implements", allowExtraRoles: false, roles: [
    { role: "implementation", required: true, types: ["urn:test:Code"], metadata: [{ key: "revision", equals: "r1" }] },
    { role: "specification", required: true, types: ["urn:test:Requirement"], metadata: [] },
  ] }], ...overrides,
})

const graph = () => ({ schema: "usl-resource-graph/v1", resources: [
  { id: "code", types: ["urn:test:Code"], locator: "https://example.test/code", metadata: { revision: "r1", nested: { keep: true } } },
  { id: "spec", types: ["urn:test:Requirement"], locator: "https://example.test/spec", metadata: { title: "spec" } },
], meanings: [{ id: "implements", description: "declared implementation" }], links: [{ id: "link", meaning: "implements", participants: [
  { role: "implementation", resource: "code" }, { role: "specification", resource: "spec" },
] }], provenance: { sources: ["spec"], activity: "code" } })

const prepared = (value = graph(), suppliedProfile: unknown = profile()) => {
  const raw = JSON.stringify(value)
  return prepareResourceContextGraph(raw, { namespace: "test.context", profile: suppliedProfile, expectedSourceDigest: digestSource(raw) })
}

test("strict resource preparation requires a closed complete profile and an exact raw snapshot pin", () => {
  assert.ok(Either.isRight(prepared()))
  const open = profile({ closedMeanings: false })
  assert.ok(Either.isLeft(prepared(graph(), open)))
  const optional = profile(); (optional.meanings[0]!.roles[0]! as { required: boolean }).required = false
  assert.ok(Either.isLeft(prepared(graph(), optional)))
  const extra = profile(); (extra.meanings[0]! as { allowExtraRoles: boolean }).allowExtraRoles = true
  assert.ok(Either.isLeft(prepared(graph(), extra)))
  const raw = JSON.stringify(graph())
  assert.ok(Either.isLeft(prepareResourceContextGraph(raw, { namespace: "test.context", profile: profile(), expectedSourceDigest: digestSource(`${raw}changed`) })))
})

test("strict resource preparation rejects wrong roles and unprofiled meanings while retaining metadata and provenance", () => {
  const wrong = graph(); wrong.links[0]!.participants[0]!.resource = "spec"
  assert.ok(Either.isLeft(prepared(wrong)))
  const unprofiled = graph(); unprofiled.meanings.push({ id: "unprofiled", description: "x" }); unprofiled.links.push({ id: "other", meaning: "unprofiled", participants: [{ role: "subject", resource: "code" }] })
  assert.ok(Either.isLeft(prepared(unprofiled)))
  const result = Either.getOrThrow(prepared())
  assert.equal(result.source.adapter, "resource-graph/v2")
  const descriptions = result.plan.meanings.map(meaning => meaning.description)
  assert.ok(descriptions.some(description => description.includes('"revision":"r1"')))
  assert.ok(descriptions.some(description => description.includes('"sources":["spec"]')))
})

test("default resource adaptation remains permissive when callers do not choose preparation", () => {
  const value = graph(); value.links[0]!.participants[0]!.resource = "spec"
  assert.ok(Either.isRight(adaptResourceGraph(JSON.stringify(value), { namespace: "legacy" })))
})

test("property preparation pins the snapshot and always retains node and relation properties", () => {
  const value = { nodes: [
    { uid: "n1", properties: { locator: "kg://test/n1", revision: "r1" } },
    { uid: "n2", properties: { locator: "kg://test/n2", nested: { keep: true } } },
  ], relations: [{ uid: "e1", from_uid: "n1", to_uid: "n2", type: "IMPLEMENTS", properties: { description: "declared", evidence: { run: 1 } } }] }
  const raw = JSON.stringify(value), options = { namespace: "test.property", kgSource: "test", expectedSourceDigest: digestSource(raw) }
  const result = Either.getOrThrow(preparePropertyContextGraph(raw, options))
  assert.equal(result.source.adapter, "property-graph/v3")
  assert.ok(result.plan.meanings.some(meaning => meaning.description.includes('"evidence":{"run":1}')))
  assert.ok(Either.isLeft(preparePropertyContextGraph(raw, { ...options, expectedSourceDigest: digestSource("stale") })))
})
