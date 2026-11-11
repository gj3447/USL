/** CI reuses the same authored cases as loop-eval; no extra oracle or CLI dependency. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const Provider = createRequire(fileURLToPath(import.meta.url))("./fixtures/standard-profile-adapters/provider.cjs")
const fixture = JSON.parse(await readFile(new URL("./fixtures/standard-profile-adapters/eval.json", import.meta.url), "utf8")) as {
  tests: { description: string; vars: { input: string }; assert: { type: string; value: string }[] }[]
}
for (const row of fixture.tests) test("CP19: " + row.description, async () => {
  assert.equal(row.assert.length, 1); assert.equal(row.assert[0]!.type, "equals")
  const result = await new Provider().callApi(row.vars.input)
  assert.deepEqual(JSON.parse(result.output), JSON.parse(row.assert[0]!.value))
})

// Expected values are authored from the SKOS Reference statements, not from the implementation.
import { validateSkosRelations } from "../src/addons/standard-profile-adapters.js"
import { data, Q, N, L, B } from "./graph-engine-fixture.js"
const SK = "http://www.w3.org/2004/02/skos/core#", TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"
const rel = (quads: Parameters<typeof data>[0], options: unknown = {}) => {
  const r = validateSkosRelations(data(quads), options)
  return r.status === "CHECKED" ? { conforms: r.conforms, conditions: r.violations.map(v => v.condition), witnesses: r.violations.map(v => [v.firstQuad, v.conflictingQuad]) } : { code: r.code }
}
test("CP19 relations: hierarchy, association and mapping links that do not overlap conform", () => {
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", N("urn:b")), Q(N("urn:b"), SK + "broader", N("urn:c")), Q(N("urn:a"), SK + "related", N("urn:d")),
    Q(N("urn:a"), SK + "exactMatch", N("urn:x")), Q(N("urn:a"), SK + "closeMatch", N("urn:b")), Q(N("urn:a"), SK + "inScheme", N("urn:scheme")),
    Q(N("urn:a"), SK + "broader", N("urn:a2")), Q(N("urn:a2"), SK + "broader", N("urn:a"))]), { conforms: true, conditions: [], witnesses: [] })
})
test("CP19 relations: S27 holds through transitive, inverse and mapping sub-properties in either direction", () => {
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", N("urn:b")), Q(N("urn:c"), SK + "narrower", N("urn:b")), Q(N("urn:c"), SK + "related", N("urn:a"))]),
    { conforms: false, conditions: ["S27"], witnesses: [[0, 2]] })
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broadMatch", N("urn:b")), Q(N("urn:a"), SK + "relatedMatch", N("urn:b"))]).conditions, ["S27"])
  assert.deepEqual(rel([Q(N("urn:a"), SK + "narrowerTransitive", N("urn:b")), Q(N("urn:a"), SK + "related", N("urn:b"))]).conditions, ["S27"])
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", N("urn:b")), Q(N("urn:a"), SK + "related", N("urn:c"))]).conditions, [])
})
test("CP19 relations: S46 uses symmetric transitive exactMatch and the narrowMatch inverse", () => {
  assert.deepEqual(rel([Q(N("urn:a"), SK + "exactMatch", N("urn:b")), Q(N("urn:c"), SK + "exactMatch", N("urn:b")), Q(N("urn:c"), SK + "narrowMatch", N("urn:a"))]),
    { conforms: false, conditions: ["S46"], witnesses: [[0, 2]] })
  assert.deepEqual(rel([Q(N("urn:a"), SK + "exactMatch", N("urn:b")), Q(N("urn:b"), SK + "relatedMatch", N("urn:a"))]).conditions, ["S46"])
  assert.deepEqual(rel([Q(N("urn:a"), SK + "exactMatch", N("urn:b")), Q(N("urn:a"), SK + "closeMatch", N("urn:b")), Q(N("urn:a"), SK + "broadMatch", N("urn:z"))]).conditions, [])
})
test("CP19 relations: S9 and S37 use explicit types plus SKOS domain and range statements", () => {
  assert.deepEqual(rel([Q(N("urn:s"), TYPE, N(SK + "ConceptScheme")), Q(N("urn:s"), SK + "broader", N("urn:b"))]), { conforms: false, conditions: ["S9"], witnesses: [[0, 1]] })
  assert.deepEqual(rel([Q(N("urn:c"), SK + "topConceptOf", N("urn:s")), Q(N("urn:s"), SK + "related", N("urn:x"))]).conditions, ["S9"])
  assert.deepEqual(rel([Q(N("urn:k"), TYPE, N(SK + "OrderedCollection")), Q(N("urn:k"), TYPE, N(SK + "Concept"))]).conditions, ["S37"])
  assert.deepEqual(rel([Q(N("urn:k"), SK + "member", N("urn:c")), Q(N("urn:x"), SK + "hasTopConcept", N("urn:c")), Q(N("urn:y"), SK + "inScheme", N("urn:k"))]).conditions, ["S37"])
  assert.deepEqual(rel([Q(N("urn:k"), SK + "member", N("urn:c")), Q(N("urn:k"), SK + "member", N("urn:k2")), Q(N("urn:k2"), TYPE, N(SK + "Collection"))]).conditions, [])
})
test("CP19 relations: graphs and blank scopes stay separate; malformed and over-budget input is rejected", () => {
  const G = N("urn:g")
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", N("urn:b")), Q(N("urn:a"), SK + "related", N("urn:b"), G)]).conditions, [])
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", N("urn:b"), G), Q(N("urn:a"), SK + "related", N("urn:b"), G)], { graph: G }).conditions, ["S27"])
  assert.deepEqual(rel([Q(B("x", "urn:scope:1"), SK + "broader", N("urn:b")), Q(B("x", "urn:scope:2"), SK + "related", N("urn:b"))]).conditions, [])
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", L("b"))]), { code: "RELATION_OBJECT_NOT_RESOURCE" })
  assert.deepEqual(rel([Q(N("urn:a"), SK + "broader", N("urn:b"))], { graph: G }), { code: "GRAPH_NOT_AVAILABLE" })
  const chain = Array.from({ length: 1500 }, (_, i) => Q(N("urn:n" + i), SK + "broader", N("urn:n" + (i + 1))))
  const pairs = Array.from({ length: 1500 }, (_, i) => Q(N("urn:n0"), SK + "related", N("urn:m" + i)))
  assert.deepEqual(rel([...chain, ...pairs], { maxWork: 1000 }), { code: "WORK_LIMIT" })
  assert.deepEqual(rel([...chain, Q(N("urn:n1500"), SK + "related", N("urn:n0"))]).conditions, ["S27"])
})
