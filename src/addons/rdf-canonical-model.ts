import { z } from "zod"
import { contextPolicySchema, iri, unicode } from "./standard-interchange-model.js"

export const RDF_CANONICAL_PROFILE = Object.freeze({ id: "urn:usl:rdf-canonical-digest:v1", algorithm: "RDFC-1.0",
  processor: "rdf-canonize@5.0.0+usl-codepoint-order-v1", parser: "n3@2.13.12", authority: "NOT_GRANTED",
  meaning: "RDF_DATASET_NOT_OWL_EQUIVALENCE_OR_RESOURCE_IDENTITY" } as const)
export const CANONICAL_WIRE_LIMIT = 16 * 1024 * 1024
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/), text = unicode.max(2 * 1024 * 1024)
const common = { text, algorithm: z.literal("RDFC-1.0").default("RDFC-1.0"),
  messageDigestAlgorithm: z.enum(["SHA256", "SHA384"]).default("SHA256"), expectedSourceByteDigest: hash.optional() }
export const canonicalRequestSchema = z.discriminatedUnion("format", [
  z.strictObject({ format: z.literal("application/n-quads"), ...common }),
  z.strictObject({ format: z.literal("usl-rdf-dataset/v1"), ...common }),
  z.strictObject({ format: z.literal("application/ld+json"), ...common, blankNodeScope: iri, baseIRI: iri.optional(),
    policy: contextPolicySchema, expectedPolicyDigest: hash }),
])
export type RdfCanonicalRequest = z.input<typeof canonicalRequestSchema>
export const canonicalLimitsSchema = z.strictObject({
  maxInputBytes: z.number().int().min(1).max(2 * 1024 * 1024).default(1024 * 1024),
  maxIntermediateBytes: z.number().int().min(1024).max(8 * 1024 * 1024).default(4 * 1024 * 1024),
  maxOutputBytes: z.number().int().min(1024).max(8 * 1024 * 1024).default(4 * 1024 * 1024),
  maxQuads: z.number().int().min(1).max(20000).default(10000),
  maxBlankNodes: z.number().int().min(0).max(10000).default(1000),
  maxDeepIterations: z.number().int().min(0).max(100000).default(10000),
  timeoutMs: z.number().int().min(1).max(30000).default(5000),
  heapMiB: z.number().int().min(128).max(256).default(128),
  maxRequests: z.number().int().min(1).max(256).default(32),
  maxTotalInputBytes: z.number().int().min(1).max(256 * 1024 * 1024).default(32 * 1024 * 1024),
  maxTotalOutputBytes: z.number().int().min(1024).max(256 * 1024 * 1024).default(64 * 1024 * 1024),
  maxTotalIntermediateBytes: z.number().int().min(1024).max(256 * 1024 * 1024).default(64 * 1024 * 1024),
  maxTotalDeepIterations: z.number().int().min(0).max(10000000).default(200000),
  maxTotalTimeMs: z.number().int().min(1).max(600000).default(120000),
})
export type RdfCanonicalLimits = z.infer<typeof canonicalLimitsSchema>
export interface CanonicalBlankMapping { readonly inputLabel: string; readonly scope: string | null; readonly canonicalLabel: string }
export interface CanonicalInputContract {
  readonly schema: "usl-rdf-canonical-input/v1"
  readonly format: z.infer<typeof canonicalRequestSchema>["format"]
  readonly rawByteDigest: string
  readonly byteLength: number
  readonly algorithm: "RDFC-1.0"
  readonly messageDigestAlgorithm: "SHA256" | "SHA384"
  readonly interpretation: "NQUADS_PRESERVE_LANGUAGE_CASE" | "CP10_DATASET" | "CP10_PINNED_JSONLD"
  readonly contextPolicyDigest: string | null
  readonly blankNodeScope: string | null
  readonly baseIRI: string | null
}
export interface RdfCanonicalValue {
  readonly canonicalNQuads: string
  readonly blankNodeMap: readonly CanonicalBlankMapping[]
  readonly parsedQuads: number
  readonly uniqueQuads: number
  readonly blankNodes: number
  readonly deepIterations: number
  readonly runtime: { readonly node: string; readonly heapLimitBytes: number }
}
