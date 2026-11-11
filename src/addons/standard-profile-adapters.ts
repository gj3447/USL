/** CP19: selected vocabulary contracts; no owner access or implicit inference. */
import { z } from "zod"
import { contractDigest, contractSnapshot, freezeContract } from "../contract-core.js"
import { dataset, graphName, DEFAULT_GRAPH, RDF, key, type RdfGraph } from "./standard-interchange-model.js"

const SKOS = "http://www.w3.org/2004/02/skos/core#"
const labels = new Set([SKOS + "prefLabel", SKOS + "altLabel", SKOS + "hiddenLabel"])
const optionsSchema = z.strictObject({ graph: graphName.default(DEFAULT_GRAPH),
  maxInputBytes: z.number().int().min(1024).max(4 * 1024 * 1024).default(1024 * 1024),
  maxQuads: z.number().int().min(1).max(20000).default(10000),
  maxViolations: z.number().int().min(1).max(1000).default(100) })
export interface SkosLabelViolation { readonly condition: "S13" | "S14"; readonly firstQuad: number; readonly conflictingQuad: number }
export type SkosLabelResult =
  | { readonly status: "CHECKED"; readonly profile: "urn:usl:skos-tagged-labels:v1"; readonly conforms: boolean;
      readonly checkedGraph: RdfGraph; readonly checkedLabels: number; readonly datasetDigest: string;
      readonly conditions: readonly ["S13", "S14"]; readonly violations: readonly SkosLabelViolation[];
      readonly entailment: "NONE"; readonly authority: "NOT_GRANTED" }
  | { readonly status: "REJECTED"; readonly code: string; readonly at: string }

/** Explicit S13/S14 triples in one graph. Only language-tagged label literals are in this profile. */
export function validateSkosTaggedLabels(input: unknown, options: unknown = {}): SkosLabelResult {
  try {
    const limits = optionsSchema.parse(contractSnapshot(options, 32 * 1024))
    const d = dataset(contractSnapshot(input, limits.maxInputBytes), limits.maxQuads)
    const selectedGraph = key(limits.graph)
    if (!d.graphs.some(g => key(g) === selectedGraph)) return { status: "REJECTED", code: "GRAPH_NOT_AVAILABLE", at: "/graph" }
    const terms = new Map<string, { predicate: string; index: number }>()
    const preferred = new Map<string, { value: string; index: number }>()
    const violations: SkosLabelViolation[] = []
    let checkedLabels = 0
    for (const [index, q] of d.quads.entries()) {
      if (key(q.graph) !== selectedGraph || !labels.has(q.predicate.value)) continue
      if (q.object.termType !== "Literal" || q.object.datatype !== RDF + "langString" || !q.object.language) {
        return { status: "REJECTED", code: "LABEL_OUTSIDE_TAGGED_PROFILE", at: `/quads/${index}/object` }
      }
      checkedLabels++
      const subject = key(q.subject), literal = key(q.object), pair = JSON.stringify([subject, literal])
      const seen = terms.get(pair)
      if (seen && seen.predicate !== q.predicate.value) violations.push({ condition: "S13", firstQuad: seen.index, conflictingQuad: index })
      else terms.set(pair, { predicate: q.predicate.value, index })
      if (q.predicate.value === SKOS + "prefLabel") {
        const group = JSON.stringify([subject, q.object.language]), previous = preferred.get(group)
        if (previous && previous.value !== literal) violations.push({ condition: "S14", firstQuad: previous.index, conflictingQuad: index })
        else preferred.set(group, { value: literal, index })
      }
      if (violations.length > limits.maxViolations) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: `/quads/${index}` }
    }
    const result: Extract<SkosLabelResult, { status: "CHECKED" }> = { status: "CHECKED", profile: "urn:usl:skos-tagged-labels:v1", conforms: violations.length === 0,
      checkedGraph: limits.graph, checkedLabels, datasetDigest: contractDigest(d), conditions: ["S13", "S14"] as const,
      violations, entailment: "NONE", authority: "NOT_GRANTED" }
    return freezeContract(result)
  } catch (e) {
    const overBytes = e instanceof Error && e.message.includes("byte budget exceeded")
    return { status: "REJECTED", code: overBytes ? "INPUT_LIMIT" : "INVALID_INPUT", at: "/" }
  }
}

const semanticRelations = ["semanticRelation", "broader", "narrower", "related", "broaderTransitive", "narrowerTransitive", "mappingRelation",
  "closeMatch", "exactMatch", "broadMatch", "narrowMatch", "relatedMatch"].map(n => SKOS + n)
const relationOptionsSchema = z.strictObject({ graph: graphName.default(DEFAULT_GRAPH),
  maxInputBytes: z.number().int().min(1024).max(4 * 1024 * 1024).default(1024 * 1024),
  maxQuads: z.number().int().min(1).max(20000).default(10000),
  maxViolations: z.number().int().min(1).max(1000).default(100),
  maxWork: z.number().int().min(1000).max(20_000_000).default(2_000_000) })
export interface SkosRelationViolation { readonly condition: "S9" | "S27" | "S37" | "S46"; readonly firstQuad: number; readonly conflictingQuad: number }
export type SkosRelationResult =
  | { readonly status: "CHECKED"; readonly profile: "urn:usl:skos-relations:v1"; readonly conforms: boolean;
      readonly checkedGraph: RdfGraph; readonly checkedStatements: number; readonly datasetDigest: string;
      readonly conditions: readonly ["S9", "S27", "S37", "S46"]; readonly violations: readonly SkosRelationViolation[];
      readonly entailment: "SKOS_S4_TO_S8_S19_TO_S26_S29_S31_S33_S39_TO_S45_ONLY"; readonly authority: "NOT_GRANTED" }
  | { readonly status: "REJECTED"; readonly code: string; readonly at: string }

/**
 * SKOS class and property disjointness (S9, S27, S37, S46) in one graph. Applies only the SKOS data-model
 * statements named in `entailment` to explicit triples: no owl:sameAs, user sub-properties, or other graphs.
 */
export function validateSkosRelations(input: unknown, options: unknown = {}): SkosRelationResult {
  try {
    const limits = relationOptionsSchema.parse(contractSnapshot(options, 32 * 1024))
    const d = dataset(contractSnapshot(input, limits.maxInputBytes), limits.maxQuads)
    const selectedGraph = key(limits.graph)
    if (!d.graphs.some(g => key(g) === selectedGraph)) return { status: "REJECTED", code: "GRAPH_NOT_AVAILABLE", at: "/graph" }
    const CONCEPT = SKOS + "Concept", SCHEME = SKOS + "ConceptScheme", COLLECTION = SKOS + "Collection"
    const types = new Map<string, Map<string, number>>()                       // resource -> class -> first witness quad
    const up = new Map<string, { to: string; index: number }[]>()              // broaderTransitive edges before closure
    const related: { a: string; b: string; index: number }[] = [], matchChecks: { a: string; b: string; index: number }[] = []
    const parent = new Map<string, string>(), exactWitness = new Map<string, number>()
    const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; while (parent.get(x) !== r) { const n = parent.get(x)!; parent.set(x, r); x = n } return r }
    const typed = (resource: string, cls: string, index: number) => { const m = types.get(resource) ?? new Map<string, number>(); if (!m.has(cls)) m.set(cls, index); types.set(resource, m) }
    const edge = (from: string, to: string, index: number) => { const list = up.get(from) ?? []; list.push({ to, index }); up.set(from, list) }
    let checkedStatements = 0
    for (const [index, q] of d.quads.entries()) {
      if (key(q.graph) !== selectedGraph) continue
      const p = q.predicate.value, s = key(q.subject)
      if (p === RDF + "type") {
        if (q.object.termType !== "NamedNode") continue
        const cls = q.object.value === SKOS + "OrderedCollection" ? COLLECTION : q.object.value                          // S29
        if (cls === CONCEPT || cls === SCHEME || cls === COLLECTION) { typed(s, cls, index); checkedStatements++ }
        continue
      }
      if (!p.startsWith(SKOS)) continue
      const local = p.slice(SKOS.length), relation = semanticRelations.includes(p)
      const structural = relation || ["inScheme", "topConceptOf", "hasTopConcept", "member", "memberList"].includes(local)
      if (!structural) continue
      if (q.object.termType === "Literal") return { status: "REJECTED", code: "RELATION_OBJECT_NOT_RESOURCE", at: `/quads/${index}/object` }
      const o = key(q.object); checkedStatements++
      if (relation) { typed(s, CONCEPT, index); typed(o, CONCEPT, index) }                                                // S19-S22, S39-S42
      else if (local === "inScheme") typed(o, SCHEME, index)                                                              // S4
      else if (local === "topConceptOf") { typed(o, SCHEME, index); typed(s, CONCEPT, index) }                           // S7, S8, S6
      else if (local === "hasTopConcept") { typed(s, SCHEME, index); typed(o, CONCEPT, index) }                          // S5, S6
      else typed(s, COLLECTION, index)                                                                                    // S31, S33+S29
      if (local === "broader" || local === "broaderTransitive" || local === "broadMatch") edge(s, o, index)              // S22, S41
      if (local === "narrower" || local === "narrowerTransitive" || local === "narrowMatch") edge(o, s, index)           // S25, S26, S43
      if (local === "related" || local === "relatedMatch") related.push({ a: s, b: o, index })                           // S41
      if (local === "broadMatch" || local === "relatedMatch") matchChecks.push({ a: s, b: o, index })
      if (local === "narrowMatch") matchChecks.push({ a: o, b: s, index })                                               // S43
      if (local === "exactMatch") {
        for (const x of [s, o]) { if (!parent.has(x)) parent.set(x, x); if (!exactWitness.has(x)) exactWitness.set(x, index) }
        parent.set(find(s), find(o))                                                                                       // S44, S45
      }
    }
    const violations: SkosRelationViolation[] = []
    const over = () => violations.length > limits.maxViolations
    for (const [, classes] of types) {
      for (const [a, b, condition] of [[SCHEME, CONCEPT, "S9"], [COLLECTION, CONCEPT, "S37"], [COLLECTION, SCHEME, "S37"]] as const) {
        if (classes.has(a) && classes.has(b)) violations.push({ condition, firstQuad: Math.min(classes.get(a)!, classes.get(b)!), conflictingQuad: Math.max(classes.get(a)!, classes.get(b)!) })
      }
      if (over()) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: "/" }
    }
    let work = 0
    // First hierarchy edge of a broaderTransitive path from -> to (S24), or undefined.
    const path = (from: string, to: string): number | undefined => {
      const seen = new Set<string>(), queue: { node: string; first: number }[] = []
      for (const e of up.get(from) ?? []) queue.push({ node: e.to, first: e.index })
      for (let i = 0; i < queue.length; i++) {
        if (++work > limits.maxWork) throw new Error("work limit")
        const { node, first } = queue[i]!
        if (node === to) return first
        if (seen.has(node)) continue
        seen.add(node)
        for (const e of up.get(node) ?? []) queue.push({ node: e.to, first })
      }
      return undefined
    }
    for (const r of related) {                                                                                             // S23, S27
      const hit = path(r.a, r.b) ?? path(r.b, r.a)
      if (hit !== undefined) violations.push({ condition: "S27", firstQuad: Math.min(r.index, hit), conflictingQuad: Math.max(r.index, hit) })
      if (over()) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: `/quads/${r.index}` }
    }
    for (const m of matchChecks) {                                                                                         // S46
      if (!parent.has(m.a) || !parent.has(m.b) || find(m.a) !== find(m.b)) continue
      const exact = exactWitness.get(m.a)!
      violations.push({ condition: "S46", firstQuad: Math.min(exact, m.index), conflictingQuad: Math.max(exact, m.index) })
      if (over()) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: `/quads/${m.index}` }
    }
    const result: Extract<SkosRelationResult, { status: "CHECKED" }> = { status: "CHECKED", profile: "urn:usl:skos-relations:v1", conforms: violations.length === 0,
      checkedGraph: limits.graph, checkedStatements, datasetDigest: contractDigest(d), conditions: ["S9", "S27", "S37", "S46"] as const,
      violations, entailment: "SKOS_S4_TO_S8_S19_TO_S26_S29_S31_S33_S39_TO_S45_ONLY", authority: "NOT_GRANTED" }
    return freezeContract(result)
  } catch (e) {
    const message = e instanceof Error ? e.message : ""
    return { status: "REJECTED", code: message.includes("byte budget exceeded") ? "INPUT_LIMIT" : message === "work limit" ? "WORK_LIMIT" : "INVALID_INPUT", at: "/" }
  }
}

const DQV = "http://www.w3.org/ns/dqv#", PROV = "http://www.w3.org/ns/prov#", UNIT = "http://purl.org/linked-data/sdmx/2009/attribute#unitMeasure"
const measurementOptionsSchema = z.strictObject({ graph: graphName.default(DEFAULT_GRAPH),
  maxInputBytes: z.number().int().min(1024).max(4 * 1024 * 1024).default(1024 * 1024),
  maxQuads: z.number().int().min(1).max(20000).default(10000),
  maxViolations: z.number().int().min(1).max(1000).default(100) })
export type QualityMeasurementRule = "METRIC_PRESENT" | "ONE_TARGET" | "ONE_VALUE" | "ONE_METRIC" | "VALUE_IS_LITERAL" | "UNIT_FOR_NUMERIC_VALUE" | "PROVENANCE_PRESENT" | "EXPECTED_DATATYPE"
/** DQV_STATED_CARDINALITY: Data Quality Vocabulary 4.1.1/4.1.3/4.1.4 cardinalities. USL_LOCAL_RULE: stricter export rule. */
export type QualityMeasurementRuleBasis = "DQV_STATED_CARDINALITY" | "USL_LOCAL_RULE"
export interface QualityMeasurementViolation { readonly rule: QualityMeasurementRule; readonly basis: QualityMeasurementRuleBasis; readonly measurementQuad: number; readonly conflictingQuad?: number }
const ruleBasis: Record<QualityMeasurementRule, QualityMeasurementRuleBasis> = { METRIC_PRESENT: "DQV_STATED_CARDINALITY", ONE_TARGET: "DQV_STATED_CARDINALITY", ONE_VALUE: "DQV_STATED_CARDINALITY",
  ONE_METRIC: "USL_LOCAL_RULE", VALUE_IS_LITERAL: "USL_LOCAL_RULE", UNIT_FOR_NUMERIC_VALUE: "USL_LOCAL_RULE", PROVENANCE_PRESENT: "USL_LOCAL_RULE", EXPECTED_DATATYPE: "USL_LOCAL_RULE" }
const numericTypes = new Set(["decimal", "integer", "double", "float", "long", "int", "short", "byte", "nonNegativeInteger", "positiveInteger", "nonPositiveInteger",
  "negativeInteger", "unsignedLong", "unsignedInt", "unsignedShort", "unsignedByte"].map(t => "http://www.w3.org/2001/XMLSchema#" + t))
export type QualityMeasurementResult =
  | { readonly status: "CHECKED"; readonly profile: "urn:usl:dqv-measurement-export:v1"; readonly conforms: boolean;
      readonly checkedGraph: RdfGraph; readonly checkedMeasurements: number; readonly datasetDigest: string;
      readonly violations: readonly QualityMeasurementViolation[];
      readonly basis: "USL_LOCAL_EXPORT_CONTRACT_NOT_DQV_CONFORMANCE"; readonly entailment: "DQV_DOMAIN_RANGE_INVERSE_OF_MEASUREMENT_PROPERTIES_ONLY"; readonly authority: "NOT_GRANTED" }
  | { readonly status: "REJECTED"; readonly code: string; readonly at: string }

/**
 * A USL export contract for dqv:QualityMeasurement in one graph. Each violation names its basis: the DQV Note
 * states isMeasurementOf >= 1, computedOn = 1 and value = 1; the remaining rules are stricter USL export rules
 * (one metric, a literal value, a unit for numeric values, and a provenance link).
 */
export function validateQualityMeasurements(input: unknown, options: unknown = {}): QualityMeasurementResult {
  try {
    const limits = measurementOptionsSchema.parse(contractSnapshot(options, 32 * 1024))
    const d = dataset(contractSnapshot(input, limits.maxInputBytes), limits.maxQuads)
    const selectedGraph = key(limits.graph)
    if (!d.graphs.some(g => key(g) === selectedGraph)) return { status: "REJECTED", code: "GRAPH_NOT_AVAILABLE", at: "/graph" }
    type Seen = { first: number; metrics: Map<string, number>; targets: Map<string, number>; values: { datatype: string | null; index: number }[]; unit: boolean; provenance: boolean }
    const measurements = new Map<string, Seen>(), expected = new Map<string, Set<string>>()
    const at = (resource: string, index: number) => { let m = measurements.get(resource); if (!m) { m = { first: index, metrics: new Map(), targets: new Map(), values: [], unit: false, provenance: false }; measurements.set(resource, m) } return m }
    const pending: { subject: string; predicate: string; object: typeof d.quads[number]["object"]; index: number }[] = []
    for (const [index, q] of d.quads.entries()) {
      if (key(q.graph) !== selectedGraph) continue
      const p = q.predicate.value, s = key(q.subject), resourceObject = q.object.termType !== "Literal"
      if (p === RDF + "type" && q.object.termType === "NamedNode" && q.object.value === DQV + "QualityMeasurement") at(s, index)
      else if (p === DQV + "value") at(s, index).values.push({ datatype: q.object.termType === "Literal" ? q.object.datatype : null, index })
      else if (p === DQV + "computedOn") { if (!resourceObject) return { status: "REJECTED", code: "TARGET_NOT_RESOURCE", at: `/quads/${index}/object` }; const m = at(s, index), o = key(q.object); if (!m.targets.has(o)) m.targets.set(o, index) }
      else if (p === DQV + "hasQualityMeasurement") { if (!resourceObject) return { status: "REJECTED", code: "MEASUREMENT_NOT_RESOURCE", at: `/quads/${index}/object` }; const m = at(key(q.object), index); if (!m.targets.has(s)) m.targets.set(s, index) }
      else if (p === DQV + "expectedDataType" && q.object.termType === "NamedNode") { const set = expected.get(s) ?? new Set<string>(); set.add(q.object.value); expected.set(s, set) }
      else if (p === DQV + "isMeasurementOf" || p === UNIT || p === PROV + "wasGeneratedBy" || p === PROV + "wasDerivedFrom") pending.push({ subject: s, predicate: p, object: q.object, index })
    }
    // isMeasurementOf has domain qb:Observation, so it does not by itself make a subject a QualityMeasurement.
    for (const x of pending) {
      const m = measurements.get(x.subject); if (!m) continue
      if (x.object.termType === "Literal") { if (x.predicate === DQV + "isMeasurementOf") return { status: "REJECTED", code: "METRIC_NOT_RESOURCE", at: `/quads/${x.index}/object` }; continue }
      if (x.predicate === DQV + "isMeasurementOf") { const o = key(x.object); if (!m.metrics.has(o)) m.metrics.set(o, x.index) }
      else if (x.predicate === UNIT) m.unit = true
      else m.provenance = true
    }
    const violations: QualityMeasurementViolation[] = []
    const add = (rule: QualityMeasurementRule, measurementQuad: number, conflictingQuad?: number) => {
      violations.push(conflictingQuad === undefined ? { rule, basis: ruleBasis[rule], measurementQuad } : { rule, basis: ruleBasis[rule], measurementQuad, conflictingQuad }) }
    for (const m of measurements.values()) {
      if (m.metrics.size === 0) add("METRIC_PRESENT", m.first)
      if (m.metrics.size > 1) add("ONE_METRIC", m.first, [...m.metrics.values()][1])
      if (m.targets.size !== 1) add("ONE_TARGET", m.first, [...m.targets.values()][1])
      if (m.values.length !== 1) add("ONE_VALUE", m.first, m.values[1]?.index)
      const nonLiteral = m.values.find(v => v.datatype === null), literal = m.values.length === 1 && !nonLiteral
      if (nonLiteral) add("VALUE_IS_LITERAL", m.first, nonLiteral.index)
      // DQV says the unit "should" be given; a boolean or string result has no unit, a numeric weight needs one.
      if (!m.unit && m.values.some(v => v.datatype !== null && numericTypes.has(v.datatype))) add("UNIT_FOR_NUMERIC_VALUE", m.first)
      if (!m.provenance) add("PROVENANCE_PRESENT", m.first)
      if (literal && m.metrics.size === 1) {
        const types = expected.get([...m.metrics.keys()][0]!)
        if (types && !types.has(m.values[0]!.datatype!)) add("EXPECTED_DATATYPE", m.first, m.values[0]!.index)
      }
      if (violations.length > limits.maxViolations) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: `/quads/${m.first}` }
    }
    const result: Extract<QualityMeasurementResult, { status: "CHECKED" }> = { status: "CHECKED", profile: "urn:usl:dqv-measurement-export:v1", conforms: violations.length === 0,
      checkedGraph: limits.graph, checkedMeasurements: measurements.size, datasetDigest: contractDigest(d), violations,
      basis: "USL_LOCAL_EXPORT_CONTRACT_NOT_DQV_CONFORMANCE", entailment: "DQV_DOMAIN_RANGE_INVERSE_OF_MEASUREMENT_PROPERTIES_ONLY", authority: "NOT_GRANTED" }
    return freezeContract(result)
  } catch (e) {
    return { status: "REJECTED", code: e instanceof Error && e.message.includes("byte budget exceeded") ? "INPUT_LIMIT" : "INVALID_INPUT", at: "/" }
  }
}

const DCAT = "http://www.w3.org/ns/dcat#", VOID = "http://rdfs.org/ns/void#", XSD = "http://www.w3.org/2001/XMLSchema#"
const voidCounts = new Set(["triples", "entities", "classes", "properties", "distinctSubjects", "distinctObjects", "documents"].map(n => VOID + n))
export type DatasetDescriptionRule = "ACCESS_LOCATION_PRESENT" | "LOCATION_IS_IRI" | "DISTRIBUTION_ATTRIBUTED" | "COUNT_IS_NONNEGATIVE_INTEGER" | "BYTE_SIZE_IS_NONNEGATIVE_NUMBER"
export interface DatasetDescriptionViolation { readonly rule: DatasetDescriptionRule; readonly quad: number }
export type DatasetDescriptionResult =
  | { readonly status: "CHECKED"; readonly profile: "urn:usl:dataset-description-export:v1"; readonly conforms: boolean;
      readonly checkedGraph: RdfGraph; readonly checkedDistributions: number; readonly checkedStatements: number; readonly datasetDigest: string;
      readonly violations: readonly DatasetDescriptionViolation[];
      readonly basis: "USL_LOCAL_EXPORT_CONTRACT_NOT_DCAT_OR_VOID_CONFORMANCE"; readonly entailment: "DCAT_DISTRIBUTION_DOMAIN_RANGE_ONLY"; readonly authority: "NOT_GRANTED" }
  | { readonly status: "REJECTED"; readonly code: string; readonly at: string }

/**
 * A USL export contract for DCAT distributions and VoID statistics in one graph. DCAT states no cardinality
 * constraints and VoID is an Interest Group Note, so the presence rules are local. Locations are never fetched.
 */
export function validateDatasetDescriptions(input: unknown, options: unknown = {}): DatasetDescriptionResult {
  try {
    const limits = measurementOptionsSchema.parse(contractSnapshot(options, 32 * 1024))
    const d = dataset(contractSnapshot(input, limits.maxInputBytes), limits.maxQuads)
    const selectedGraph = key(limits.graph)
    if (!d.graphs.some(g => key(g) === selectedGraph)) return { status: "REJECTED", code: "GRAPH_NOT_AVAILABLE", at: "/graph" }
    const distributions = new Map<string, { first: number; located: boolean; attributed: boolean }>(), violations: DatasetDescriptionViolation[] = []
    const dist = (resource: string, index: number) => { let x = distributions.get(resource); if (!x) { x = { first: index, located: false, attributed: false }; distributions.set(resource, x) } return x }
    let checkedStatements = 0
    for (const [index, q] of d.quads.entries()) {
      if (key(q.graph) !== selectedGraph) continue
      const p = q.predicate.value, s = key(q.subject), o = q.object
      if (p === RDF + "type") { if (o.termType === "NamedNode" && o.value === DCAT + "Distribution") dist(s, index); continue }
      if (p === DCAT + "distribution") {
        checkedStatements++
        if (o.termType === "Literal") return { status: "REJECTED", code: "DISTRIBUTION_NOT_RESOURCE", at: `/quads/${index}/object` }
        dist(key(o), index).attributed = true
      } else if (p === DCAT + "accessURL" || p === DCAT + "downloadURL" || p === VOID + "dataDump") {
        checkedStatements++
        const x = p === VOID + "dataDump" ? undefined : dist(s, index)
        if (o.termType !== "NamedNode") violations.push({ rule: "LOCATION_IS_IRI", quad: index })
        else if (x) x.located = true
      } else if (p === DCAT + "byteSize") {
        checkedStatements++; dist(s, index)
        const numeric = o.termType === "Literal" && [XSD + "decimal", XSD + "integer", XSD + "nonNegativeInteger"].includes(o.datatype) && /^[+]?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)$/.test(o.value)
        if (!numeric || (o.datatype !== XSD + "decimal" && !/^[+]?[0-9]+$/.test(o.value))) violations.push({ rule: "BYTE_SIZE_IS_NONNEGATIVE_NUMBER", quad: index })
      } else if (voidCounts.has(p)) {
        checkedStatements++
        if (o.termType !== "Literal" || o.datatype !== XSD + "integer" || !/^[+]?[0-9]+$/.test(o.value)) violations.push({ rule: "COUNT_IS_NONNEGATIVE_INTEGER", quad: index })
      }
      if (violations.length > limits.maxViolations) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: `/quads/${index}` }
    }
    for (const x of distributions.values()) {
      if (!x.located) violations.push({ rule: "ACCESS_LOCATION_PRESENT", quad: x.first })
      if (!x.attributed) violations.push({ rule: "DISTRIBUTION_ATTRIBUTED", quad: x.first })
      if (violations.length > limits.maxViolations) return { status: "REJECTED", code: "VIOLATION_LIMIT", at: `/quads/${x.first}` }
    }
    const result: Extract<DatasetDescriptionResult, { status: "CHECKED" }> = { status: "CHECKED", profile: "urn:usl:dataset-description-export:v1", conforms: violations.length === 0,
      checkedGraph: limits.graph, checkedDistributions: distributions.size, checkedStatements, datasetDigest: contractDigest(d), violations,
      basis: "USL_LOCAL_EXPORT_CONTRACT_NOT_DCAT_OR_VOID_CONFORMANCE", entailment: "DCAT_DISTRIBUTION_DOMAIN_RANGE_ONLY", authority: "NOT_GRANTED" }
    return freezeContract(result)
  } catch (e) {
    return { status: "REJECTED", code: e instanceof Error && e.message.includes("byte budget exceeded") ? "INPUT_LIMIT" : "INVALID_INPUT", at: "/" }
  }
}
