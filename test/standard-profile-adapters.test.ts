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

// Expected values follow DQV 4.1 cardinalities (isMeasurementOf >= 1, computedOn = 1, value = 1) plus the documented local rules.
import { validateQualityMeasurements } from "../src/addons/standard-profile-adapters.js"
const DQ = "http://www.w3.org/ns/dqv#", PV = "http://www.w3.org/ns/prov#", UM = "http://purl.org/linked-data/sdmx/2009/attribute#unitMeasure", XD = "http://www.w3.org/2001/XMLSchema#"
const M = N("urn:m"), full = (value = L("0.9", XD + "decimal")) => [Q(M, TYPE, N(DQ + "QualityMeasurement")), Q(M, DQ + "isMeasurementOf", N("urn:metric")),
  Q(M, DQ + "computedOn", N("urn:dataset")), Q(M, DQ + "value", value), Q(M, UM, N("urn:unit:ratio")), Q(M, PV + "wasGeneratedBy", N("urn:run"))]
const qm = (quads: Parameters<typeof data>[0], options: unknown = {}) => {
  const r = validateQualityMeasurements(data(quads), options)
  return r.status === "CHECKED" ? { n: r.checkedMeasurements, rules: r.violations.map(v => v.rule) } : { code: r.code }
}
test("CP19 quality measurement: a complete measurement conforms and reports a local, non-DQV basis", () => {
  const r = validateQualityMeasurements(data(full()))
  assert.equal(r.status, "CHECKED"); if (r.status !== "CHECKED") return
  assert.equal(r.conforms, true); assert.equal(r.checkedMeasurements, 1); assert.equal(r.basis, "USL_LOCAL_EXPORT_CONTRACT_NOT_DQV_CONFORMANCE"); assert.equal(r.authority, "NOT_GRANTED")
  assert.deepEqual(qm([...full().filter(q => q.predicate.value !== DQ + "computedOn" && q.predicate.value !== PV + "wasGeneratedBy"),
    Q(N("urn:dataset"), DQ + "hasQualityMeasurement", M), Q(M, PV + "wasDerivedFrom", N("urn:other"))]), { n: 1, rules: [] })
})
test("CP19 quality measurement: the DQV Note's own section 6.3 example conforms (boolean value, no unit)", () => {
  const D = N("urn:myDatasetDistribution"), my = N("urn:myMeasurement"), metric = N("urn:downloadURLAvailabilityMetric")
  assert.deepEqual(qm([Q(D, DQ + "hasQualityMeasurement", my), Q(my, TYPE, N(DQ + "QualityMeasurement")), Q(my, DQ + "computedOn", D),
    Q(my, DQ + "isMeasurementOf", metric), Q(my, DQ + "value", L("true", XD + "boolean")), Q(my, PV + "wasAttributedTo", N("urn:myQualityChecker")),
    Q(my, PV + "generatedAtTime", L("2015-05-27T02:52:02Z", XD + "dateTime")), Q(my, PV + "wasGeneratedBy", N("urn:myQualityChecking")),
    Q(metric, TYPE, N(DQ + "Metric")), Q(metric, DQ + "expectedDataType", N(XD + "boolean"))]), { n: 1, rules: [] })
})
test("CP19 quality measurement: a bare weight is not exported as a quality score", () => {
  const r = validateQualityMeasurements(data([Q(M, DQ + "value", L("0.9", XD + "decimal"))]))
  assert.equal(r.status, "CHECKED"); if (r.status !== "CHECKED") return
  assert.deepEqual(r.violations.map(v => [v.rule, v.basis]), [["METRIC_PRESENT", "DQV_STATED_CARDINALITY"], ["ONE_TARGET", "DQV_STATED_CARDINALITY"],
    ["UNIT_FOR_NUMERIC_VALUE", "USL_LOCAL_RULE"], ["PROVENANCE_PRESENT", "USL_LOCAL_RULE"]])
  assert.deepEqual(qm(full().filter(q => q.predicate.value !== UM)), { n: 1, rules: ["UNIT_FOR_NUMERIC_VALUE"] })
  assert.deepEqual(qm(full().filter(q => q.predicate.value !== PV + "wasGeneratedBy")), { n: 1, rules: ["PROVENANCE_PRESENT"] })
  assert.deepEqual(qm([...full().filter(q => q.predicate.value !== UM), Q(M, UM, L("ratio"))]), { n: 1, rules: ["UNIT_FOR_NUMERIC_VALUE"] })
  assert.deepEqual(qm(full(L("high")).filter(q => q.predicate.value !== UM)).rules, [])
})
test("CP19 quality measurement: ambiguous metric, target or value and a datatype mismatch are reported", () => {
  assert.deepEqual(qm([...full(), Q(M, DQ + "isMeasurementOf", N("urn:metric2"))]).rules, ["ONE_METRIC"])
  assert.deepEqual(qm([...full(), Q(N("urn:dataset2"), DQ + "hasQualityMeasurement", M)]).rules, ["ONE_TARGET"])
  assert.deepEqual(qm([...full(), Q(N("urn:dataset"), DQ + "hasQualityMeasurement", M)]).rules, [])
  assert.deepEqual(qm([...full(), Q(M, DQ + "value", L("0.8", XD + "decimal"))]).rules, ["ONE_VALUE"])
  assert.deepEqual(qm(full(N("urn:not-a-literal") as never)).rules, ["VALUE_IS_LITERAL"])
  assert.deepEqual(qm([...full(), Q(N("urn:metric"), DQ + "expectedDataType", N(XD + "double"))]).rules, ["EXPECTED_DATATYPE"])
  assert.deepEqual(qm([...full(), Q(N("urn:metric"), DQ + "expectedDataType", N(XD + "decimal"))]).rules, [])
})
test("CP19 quality measurement: other observations, graphs and malformed links stay out of scope or are rejected", () => {
  const G = N("urn:g")
  assert.deepEqual(qm([Q(N("urn:obs"), DQ + "isMeasurementOf", N("urn:metric")), Q(N("urn:obs"), UM, N("urn:unit"))]), { n: 0, rules: [] })
  assert.deepEqual(qm(full().map(q => ({ ...q, graph: G }))), { n: 0, rules: [] })
  assert.deepEqual(qm(full().map(q => ({ ...q, graph: G })), { graph: G }), { n: 1, rules: [] })
  assert.deepEqual(qm([...full(), Q(M, DQ + "computedOn", L("dataset"))]), { code: "TARGET_NOT_RESOURCE" })
  assert.deepEqual(qm([...full(), Q(M, DQ + "isMeasurementOf", L("metric"))]), { code: "METRIC_NOT_RESOURCE" })
  assert.deepEqual(qm(full(), { graph: G }), { code: "GRAPH_NOT_AVAILABLE" })
})

// Expected values follow the documented USL export contract; DCAT/VoID set no cardinalities.
import { validateDatasetDescriptions } from "../src/addons/standard-profile-adapters.js"
const DC = "http://www.w3.org/ns/dcat#", VD = "http://rdfs.org/ns/void#"
const dd = (quads: Parameters<typeof data>[0], options: unknown = {}) => {
  const r = validateDatasetDescriptions(data(quads), options)
  return r.status === "CHECKED" ? { n: r.checkedDistributions, rules: r.violations.map(v => v.rule) } : { code: r.code }
}
const okDist = [Q(N("urn:ds"), DC + "distribution", N("urn:dist")), Q(N("urn:dist"), DC + "downloadURL", N("https://example.invalid/data.nq")),
  Q(N("urn:dist"), DC + "byteSize", L("5120", XD + "nonNegativeInteger")), Q(N("urn:ds"), VD + "triples", L("1000", XD + "integer")), Q(N("urn:ds"), VD + "dataDump", N("https://example.invalid/dump"))]
test("CP19 dataset description: an attributed distribution with an IRI location and integer statistics conforms", () => {
  const r = validateDatasetDescriptions(data(okDist))
  assert.equal(r.status, "CHECKED"); if (r.status !== "CHECKED") return
  assert.equal(r.conforms, true); assert.equal(r.checkedDistributions, 1); assert.equal(r.basis, "USL_LOCAL_EXPORT_CONTRACT_NOT_DCAT_OR_VOID_CONFORMANCE")
  assert.deepEqual(dd([Q(N("urn:ds"), DC + "distribution", N("urn:dist")), Q(N("urn:dist"), DC + "accessURL", N("https://example.invalid/landing")), Q(N("urn:dist"), DC + "byteSize", L("1.5", XD + "decimal"))]), { n: 1, rules: [] })
  assert.deepEqual(dd([Q(N("urn:ds"), "http://purl.org/dc/terms/title", L("no distributions"))]), { n: 0, rules: [] })
})
test("CP19 dataset description: unlocated, orphan and literal-located distributions are reported", () => {
  assert.deepEqual(dd([Q(N("urn:ds"), DC + "distribution", N("urn:dist"))]), { n: 1, rules: ["ACCESS_LOCATION_PRESENT"] })
  assert.deepEqual(dd([Q(N("urn:dist"), TYPE, N(DC + "Distribution")), Q(N("urn:dist"), DC + "accessURL", N("https://example.invalid/x"))]), { n: 1, rules: ["DISTRIBUTION_ATTRIBUTED"] })
  assert.deepEqual(dd([Q(N("urn:ds"), DC + "distribution", N("urn:dist")), Q(N("urn:dist"), DC + "downloadURL", L("https://example.invalid/x"))]), { n: 1, rules: ["LOCATION_IS_IRI", "ACCESS_LOCATION_PRESENT"] })
  assert.deepEqual(dd([Q(N("urn:ds"), DC + "distribution", N("urn:dist")), Q(N("urn:dist"), DC + "accessURL", B("b"))]).rules, ["LOCATION_IS_IRI", "ACCESS_LOCATION_PRESENT"])
  assert.deepEqual(dd([Q(N("urn:ds"), VD + "dataDump", L("dump.nt"))]).rules, ["LOCATION_IS_IRI"])
})
test("CP19 dataset description: counts and sizes must be non-negative numbers of the declared kind", () => {
  for (const bad of [L("-1", XD + "integer"), L("12"), L("1e3", XD + "integer"), L("1.0", XD + "integer"), N("urn:x") as never]) assert.deepEqual(dd([Q(N("urn:ds"), VD + "triples", bad)]).rules, ["COUNT_IS_NONNEGATIVE_INTEGER"], JSON.stringify(bad))
  for (const bad of [L("-5", XD + "decimal"), L("big"), L("1.5", XD + "integer"), L("NaN", XD + "decimal")]) assert.deepEqual(dd([...okDist.slice(0, 2), Q(N("urn:dist"), DC + "byteSize", bad)]).rules, ["BYTE_SIZE_IS_NONNEGATIVE_NUMBER"], JSON.stringify(bad))
  assert.deepEqual(dd([Q(N("urn:ds"), VD + "entities", L("0", XD + "integer")), Q(N("urn:ds"), VD + "documents", L("7", XD + "integer"))]).rules, [])
})
test("CP19 dataset description: graphs stay separate and malformed links are rejected", () => {
  const G = N("urn:g")
  assert.deepEqual(dd([Q(N("urn:ds"), DC + "distribution", N("urn:dist")), Q(N("urn:dist"), DC + "accessURL", N("https://example.invalid/x"), G)]).rules, ["ACCESS_LOCATION_PRESENT"])
  assert.deepEqual(dd([Q(N("urn:ds"), DC + "distribution", L("dist"))]), { code: "DISTRIBUTION_NOT_RESOURCE" })
  assert.deepEqual(dd(okDist, { graph: G }), { code: "GRAPH_NOT_AVAILABLE" })
})
