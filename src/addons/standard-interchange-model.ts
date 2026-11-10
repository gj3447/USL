/** CP10 domain interchange data, distinct from a USL resource declaration. */
import { createHash } from "node:crypto"
import { z } from "zod"

export const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
export const XSD = "http://www.w3.org/2001/XMLSchema#"
export const MAX_WIRE_BYTES = 4 * 1024 * 1024
export const unicode = z.string().refine(s => Buffer.from(s).toString("utf8") === s, "unpaired Unicode surrogate")
// Absolute RDF IRIs, not URL normalization: preserve lexical identity and percent escapes.
// Non-ASCII whitespace such as U+00A0 can occur in an IRI. JavaScript \s
// rejects those valid characters; the forbidden ASCII range is explicit.
export const iri = unicode.min(1).max(16384).regex(/^[A-Za-z][A-Za-z0-9+.-]*:[^<>"{}|^`\\\u0000-\u0020\u007f]*$/u)
  .regex(/^(?:[^%]|%[a-fA-F0-9]{2})+$/u)
export const name = z.strictObject({ termType: z.literal("NamedNode"), value: iri })
export const blank = z.strictObject({ termType: z.literal("BlankNode"), value: unicode.min(1).max(4096), scope: iri })
export const subject = z.union([name, blank])
export const defaultGraph = z.strictObject({ termType: z.literal("DefaultGraph"), value: z.literal("") })
export const graphName = z.union([subject, defaultGraph])
export const literal = z.strictObject({ termType: z.literal("Literal"), value: unicode.max(1024 * 1024), datatype: iri,
  language: z.string().regex(/^(?:[a-z]+(?:-[a-z0-9]+)*)?$/) }).refine(t => (t.language !== "") === (t.datatype === RDF + "langString"), "language/datatype mismatch")
export const term = z.union([subject, literal])
export const quadSchema = z.strictObject({ subject, predicate: name, object: term, graph: graphName })
export const datasetSchema = z.strictObject({ schema: z.literal("usl-rdf-dataset/v1"), quads: z.array(quadSchema).max(20000), graphs: z.array(graphName).min(1).max(20001),
  blankNodeScopes: z.array(z.strictObject({ scope: iri, sourceDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/) })).max(256) })
export type RdfSubject = z.infer<typeof subject>
export type RdfTerm = z.infer<typeof term>
export type RdfGraph = z.infer<typeof graphName>
export type RdfQuad = z.infer<typeof quadSchema>
export type RdfDataset = z.infer<typeof datasetSchema>
export const DEFAULT_GRAPH = Object.freeze({ termType: "DefaultGraph", value: "" } as const)
export const key = (v: unknown): string => JSON.stringify(v)
export const bytesDigest = (v: string): string => "sha256:" + createHash("sha256").update(v).digest("hex")
export class InterchangeError extends Error {
  constructor(readonly code: string, readonly at = "/", message = code) { super(message) }
}
export function reject(code: string, at = "/", message = code): never { throw new InterchangeError(code, at, message) }

/** JSON data profile: duplicate keys and unsafe integers are errors, never last-key-wins. */
export function parseData(text: string): unknown {
  let pos = 0, nodes = 0
  const ws = () => { while (/[\x20\t\r\n]/.test(text[pos] ?? "x")) pos++ }
  const string = (): string => {
    const start = pos++
    while (pos < text.length) {
      const c = text[pos++]
      if (c === "\\") { pos++; continue }
      if (c === '"') {
        const value: unknown = JSON.parse(text.slice(start, pos))
        return unicode.parse(value)
      }
    }
    return reject("INVALID_JSON", "/", "unterminated string")
  }
  const value = (depth: number): unknown => {
    if (++nodes > 100000 || depth > 64) reject("JSON_STRUCTURE_LIMIT")
    ws(); const c = text[pos]
    if (c === '"') return string()
    if (c === "{" || c === "[") {
      const object = c === "{", result: Record<string, unknown> | unknown[] = object ? Object.create(null) : []
      const end = object ? "}" : "]", seen = new Set<string>(); pos++; ws()
      if (text[pos] === end) { pos++; return result }
      while (pos < text.length) {
        ws(); let k = ""
        if (object) {
          if (text[pos] !== '"') reject("INVALID_JSON")
          k = string(); if (seen.has(k)) reject("DUPLICATE_JSON_KEY", "/" + k)
          seen.add(k); ws(); if (text[pos++] !== ":") reject("INVALID_JSON")
        }
        const v = value(depth + 1)
        if (object) (result as Record<string, unknown>)[k] = v
        else (result as unknown[]).push(v)
        ws(); const next = text[pos++]
        if (next === end) return result
        if (next !== ",") reject("INVALID_JSON")
      }
      return reject("INVALID_JSON")
    }
    const match = /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(text.slice(pos))
    if (!match) return reject("INVALID_JSON")
    pos += match[0].length; const v: unknown = JSON.parse(match[0])
    if (typeof v === "number" && (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)) || Object.is(v, -0))) reject("UNSAFE_JSON_NUMBER")
    return v
  }
  const out = value(0); ws(); if (pos !== text.length) reject("INVALID_JSON")
  return out
}

export function dataset(input: unknown, maxQuads: number): RdfDataset {
  const d = datasetSchema.parse(input)
  if (d.quads.length > maxQuads) reject("QUAD_LIMIT")
  const graphs = new Set(d.graphs.map(key))
  if (graphs.size !== d.graphs.length || !graphs.has(key(DEFAULT_GRAPH))) reject("INVALID_GRAPH_SET")
  if (new Set(d.quads.map(key)).size !== d.quads.length) reject("DUPLICATE_QUAD")
  d.quads.forEach((q, i) => { if (!graphs.has(key(q.graph))) reject("UNDECLARED_GRAPH", "/quads/" + i + "/graph") })
  const scopes = new Set(d.blankNodeScopes.map(s => s.scope)), used = new Set<string>()
  if (scopes.size !== d.blankNodeScopes.length) reject("BLANK_SCOPE_COLLISION", "/blankNodeScopes")
  const check = (t: RdfTerm | RdfGraph, at: string) => {
    if (t.termType !== "BlankNode") return
    if (!scopes.has(t.scope)) reject("UNDECLARED_BLANK_SCOPE", at)
    used.add(t.scope)
  }
  d.quads.forEach((q, i) => { check(q.subject, `/quads/${i}/subject`); check(q.object, `/quads/${i}/object`); check(q.graph, `/quads/${i}/graph`) })
  d.graphs.forEach((g, i) => check(g, `/graphs/${i}`))
  if (used.size !== scopes.size) reject("UNUSED_BLANK_SCOPE", "/blankNodeScopes")
  return d
}
export function rejectEmptyNamedGraphs(d: RdfDataset): void {
  const populated = new Set(d.quads.map(q => key(q.graph)))
  d.graphs.forEach((g, i) => { if (g.termType !== "DefaultGraph" && !populated.has(key(g))) reject("EMPTY_NAMED_GRAPH_UNREPRESENTABLE", "/graphs/" + i) })
}

const text = unicode.max(2 * 1024 * 1024)
const syntax = z.enum(["N-Triples", "N-Quads", "Turtle", "TriG"])
const contextEntry = z.strictObject({ url: z.url().refine(s => /^https?:\/\//.test(s) && new URL(s).href === s && !new URL(s).username && !new URL(s).password && !new URL(s).hash),
  document: unicode.max(128 * 1024).refine(s => Buffer.byteLength(s) <= 128 * 1024, "pinned context byte budget exceeded"), byteDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/) })
export const contextPolicySchema = z.strictObject({ schema: z.literal("usl-pinned-contexts/v1"), entries: z.array(contextEntry).max(16), digest: z.string().regex(/^sha256:[a-f0-9]{64}$/) })
export type PinnedContextPolicy = z.infer<typeof contextPolicySchema>
export const requestSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("read-rdf"), text, syntax, blankNodeScope: iri, baseIRI: iri.optional() }),
  z.strictObject({ operation: z.literal("write-rdf"), text, syntax }),
  z.strictObject({ operation: z.literal("jsonld"), text, action: z.enum(["expand", "compact", "flatten", "to-rdf", "from-rdf"]), blankNodeScope: iri,
    context: text.optional(), policy: contextPolicySchema, expectedPolicyDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/), baseIRI: iri.optional() }),
  z.strictObject({ operation: z.literal("lpg-to-rdf"), text }),
  z.strictObject({ operation: z.literal("rdf-to-lpg"), text }),
])
export type InterchangeRequest = z.infer<typeof requestSchema>
export interface InterchangeIssue { readonly code: string; readonly at: string; readonly detail: string }
export type InterchangeValue =
  | { readonly kind: "dataset"; readonly dataset: RdfDataset }
  | { readonly kind: "rdf-text"; readonly text: string; readonly blankNodeMap: readonly { scope: string; value: string; label: string }[] }
  | { readonly kind: "jsonld"; readonly document: unknown }
  | { readonly kind: "lpg"; readonly document: unknown }

export const limitsSchema = z.strictObject({ maxQuads: z.number().int().min(1).max(20000).default(10000),
  maxInputBytes: z.number().int().min(1).max(2 * 1024 * 1024).default(1024 * 1024),
  maxOutputBytes: z.number().int().min(1024).max(8 * 1024 * 1024).default(4 * 1024 * 1024),
  timeoutMs: z.number().int().min(1).max(30000).default(5000),
  heapMiB: z.number().int().min(64).max(256).default(128),
  maxRequests: z.number().int().min(1).max(256).default(32),
  maxTotalInputBytes: z.number().int().min(1).max(256 * 1024 * 1024).default(32 * 1024 * 1024),
  maxTotalOutputBytes: z.number().int().min(1024).max(256 * 1024 * 1024).default(64 * 1024 * 1024),
  maxTotalTimeMs: z.number().int().min(1).max(300000).default(120000) })
export type InterchangeLimits = z.infer<typeof limitsSchema>
