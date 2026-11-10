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
