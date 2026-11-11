import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { dataset, datasetSchema, parseData, term, iri, literal, graphName } from "./standard-interchange-model.js"
import { lpgToRdf, rdfToLpg, type DomainPropertyGraph } from "./standard-interchange-lpg.js"
import type { RdfDataset } from "./standard-interchange-model.js"

export const graphOperationSchema = z.enum(["ASK", "SELECT", "CONSTRUCT", "DESCRIBE", "VALIDATE", "RDFS", "OWL_RL", "UPDATE", "GQL_QUERY", "GQL_UPDATE"])
export type GraphOperation = z.infer<typeof graphOperationSchema>
export const isGraphWrite = (op: GraphOperation) => op === "UPDATE" || op === "GQL_UPDATE"
const id = contractIri.max(512), text = z.string().min(1).max(2048)
export const graphEngineDescriptorSchema = z.strictObject({ schema: z.literal("usl-graph-engine/v1"), id, version: text, profile: id,
  model: z.enum(["RDF", "LPG"]), implementationDigest: contractHash, operations: z.array(graphOperationSchema).min(1).max(10),
  settings: z.record(z.string().max(256).refine(s => s !== "__proto__"), z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()])),
  io: z.enum(["INLINE_ONLY", "OWNER_REGISTERED_TRANSPORT"]), transportScopeDigest: contractHash.optional(), resourceControl: z.literal("OWNER_ENFORCES_PROCESS_LIMITS") })
export type GraphEngineDescriptor = z.infer<typeof graphEngineDescriptorSchema>
export const graphOwnerDescriptorSchema = z.strictObject({ schema: z.literal("usl-graph-owner/v1"), id, namespace: id, version: text,
  scopeDigest: contractHash, operations: z.array(graphOperationSchema).min(1).max(10), durability: z.enum(["PROCESS_LOCAL", "OWNER_DURABLE"]),
  updateContract: z.enum(["NONE", "ATOMIC_REVISION_CAS_AND_OPERATION_ID"]) })
export type GraphOwnerDescriptor = z.infer<typeof graphOwnerDescriptorSchema>
export const graphDatasetPinSchema = z.strictObject({ ownerNamespace: id, datasetId: id, revision: text, stateDigest: contractHash })
export type GraphDatasetPin = z.infer<typeof graphDatasetPinSchema>
export const graphEngineRequestSchema = z.strictObject({ schema: z.literal("usl-graph-engine-request/v1"), id, engineDigest: contractHash, ownerDigest: contractHash,
  dataset: graphDatasetPinSchema, operation: graphOperationSchema, query: z.string().max(256 * 1024).optional(), shapes: datasetSchema.optional(),
  graph: graphName.optional(),
  cache: z.enum(["BYPASS", "ALLOW"]).default("BYPASS") })
export type GraphEngineRequest = z.infer<typeof graphEngineRequestSchema>
export const graphEngineLimitsSchema = z.strictObject({ maxInputBytes: z.number().int().min(1024).max(4 * 1024 * 1024).default(2 * 1024 * 1024),
  maxOutputBytes: z.number().int().min(1024).max(8 * 1024 * 1024).default(4 * 1024 * 1024),
  maxItems: z.number().int().min(1).max(20000).default(10000), timeoutMs: z.number().int().min(1).max(30000).default(10000),
  maxCpuMs: z.number().int().min(100).max(30000).default(5000), memoryMiB: z.number().int().min(256).max(2048).default(512),
  maxRequests: z.number().int().min(1).max(256).default(32), maxTotalTimeMs: z.number().int().min(1).max(600000).default(120000),
  maxReconciliations: z.number().int().min(0).max(32).default(4),
  maxTotalCpuMs: z.number().int().min(100).max(600000).default(120000), maxTotalInputBytes: z.number().int().min(1024).max(256 * 1024 * 1024).default(64 * 1024 * 1024),
  maxTotalOutputBytes: z.number().int().min(1024).max(256 * 1024 * 1024).default(128 * 1024 * 1024),
  cacheEntries: z.number().int().min(0).max(32).default(8), cacheTtlMs: z.number().int().min(0).max(60000).default(10000) })
export type GraphEngineLimits = z.infer<typeof graphEngineLimitsSchema>
export type GraphEngineData = RdfDataset | DomainPropertyGraph
export function parseGraphEngineData(value: unknown, model: "RDF" | "LPG", maxBytes: number, maxItems: number): GraphEngineData {
  const copy = parseData(JSON.stringify(contractSnapshot(value, maxBytes)))
  return model === "RDF" ? dataset(copy, maxItems) : rdfToLpg(lpgToRdf(copy, maxItems), maxItems)
}
export function graphEngineDescriptor(input: unknown): Readonly<GraphEngineDescriptor> {
  const d = graphEngineDescriptorSchema.parse(contractSnapshot(input, 64 * 1024))
  if (new Set(d.operations).size !== d.operations.length || d.operations.some(op => d.model === "RDF" ? op.startsWith("GQL") : !op.startsWith("GQL"))) throw new Error("engine model/operation mismatch")
  if ((d.io === "OWNER_REGISTERED_TRANSPORT") !== (d.transportScopeDigest !== undefined)) throw new Error("registered transport scope is required exactly for owner transport")
  return freezeContract(d)
}
export function graphOwnerDescriptor(input: unknown): Readonly<GraphOwnerDescriptor> {
  const d = graphOwnerDescriptorSchema.parse(contractSnapshot(input, 64 * 1024))
  if (new Set(d.operations).size !== d.operations.length || (d.operations.some(isGraphWrite) && d.updateContract !== "ATOMIC_REVISION_CAS_AND_OPERATION_ID")) throw new Error("owner write contract is missing")
  return freezeContract(d)
}
export const graphSnapshotDigest = (data: GraphEngineData): string => contractDigest(data)
const variable = z.string().min(1).max(512)
const bindingRow = z.custom<Record<string, z.infer<typeof term>>>(v => v !== null && typeof v === "object" && !Array.isArray(v) &&
  Object.entries(v).every(([k, value]) => variable.safeParse(k).success && term.safeParse(value).success))
const jsonValue = z.json(), preservedJson = z.custom<z.infer<typeof jsonValue>>(v => jsonValue.safeParse(v).success)
const valueSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("BOOLEAN"), value: z.boolean() }),
  z.strictObject({ kind: z.literal("BINDINGS"), variables: z.array(variable).max(256), rows: z.array(bindingRow).max(20000) }),
  z.strictObject({ kind: z.literal("GRAPH"), dataset: datasetSchema }),
  z.strictObject({ kind: z.literal("VALIDATION"), conforms: z.boolean(), report: datasetSchema,
    results: z.array(z.strictObject({ severity: iri, focusNode: term.optional(), path: term.optional(), value: term.optional(), sourceShape: term.optional(), messages: z.array(literal).max(256) })).max(20000) }),
  z.strictObject({ kind: z.literal("UPDATE"), dataset: z.unknown() }),
  z.strictObject({ kind: z.literal("LPG_GRAPH"), graph: z.unknown() }),
  z.strictObject({ kind: z.literal("LPG_TABLE"), columns: z.array(variable).max(256), rows: z.array(z.array(preservedJson).max(256)).max(20000) }),
])
export type GraphEngineValue = z.infer<typeof valueSchema>
export function parseGraphEngineValue(value: unknown, operation: GraphOperation, model: "RDF" | "LPG", maxBytes: number, maxItems: number): GraphEngineValue {
  const v = valueSchema.parse(parseData(JSON.stringify(contractSnapshot(value, maxBytes))))
  const allowed: Record<GraphOperation, string[]> = { ASK: ["BOOLEAN"], SELECT: ["BINDINGS"], CONSTRUCT: ["GRAPH"], DESCRIBE: ["GRAPH"],
    VALIDATE: ["VALIDATION"], RDFS: ["GRAPH"], OWL_RL: ["GRAPH"], UPDATE: ["UPDATE"], GQL_QUERY: ["LPG_GRAPH", "LPG_TABLE"], GQL_UPDATE: ["UPDATE"] }
  if (!allowed[operation].includes(v.kind)) throw new Error("result kind differs from operation")
  if (v.kind === "BINDINGS") {
    if (new Set(v.variables).size !== v.variables.length || v.rows.length > maxItems || v.rows.some(row => Object.keys(row).some(k => !v.variables.includes(k)))) throw new Error("invalid result bindings")
  } else if (v.kind === "GRAPH") v.dataset = dataset(v.dataset, maxItems)
  else if (v.kind === "VALIDATION") {
    v.report = dataset(v.report, maxItems); if (v.results.length > maxItems) throw new Error("validation result limit")
  } else if (v.kind === "UPDATE") v.dataset = parseGraphEngineData(v.dataset, model, maxBytes, maxItems)
  else if (v.kind === "LPG_GRAPH") v.graph = parseGraphEngineData(v.graph, "LPG", maxBytes, maxItems)
  else if (v.kind === "LPG_TABLE" && (v.rows.length > maxItems || new Set(v.columns).size !== v.columns.length || v.rows.some(r => r.length !== v.columns.length))) throw new Error("invalid LPG table")
  return freezeContract(structuredClone(v))
}
