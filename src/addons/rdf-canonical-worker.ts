import { parentPort, workerData } from "node:worker_threads"
import { getHeapStatistics } from "node:v8"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { DataFactory, Literal, Parser, type ParserOptions, type Quad, type Term } from "n3"
import { z } from "zod"
import { canonicalLimitsSchema, type CanonicalBlankMapping } from "./rdf-canonical-model.js"
import { canonicalizeOrdered, type CanonicalTerm as NativeTerm, type CanonicalQuad as NativeQuad } from "./rdf-canonical-order.js"
import { dataset, iri, unicode, parseData, reject, rejectEmptyNamedGraphs, InterchangeError, type RdfGraph, type RdfTerm } from "./standard-interchange-model.js"

const require = createRequire(fileURLToPath(import.meta.url))

// N3's default factory/getter lowercases language tags. RDFC serializes the
// supplied RDF terms; preserve spelling for the direct N-Quads input profile.
function caseLiteral(value: string, language: string): Literal {
  const literal = new Literal('"' + value + '"@' + language)
  Object.defineProperty(literal, "language", { value: language, enumerable: true })
  return literal
}

async function main() {
  if (require("rdf-canonize/package.json").version !== "5.0.0") reject("PROCESSOR_VERSION_MISMATCH")
  const input = z.strictObject({ text: unicode.max(8 * 1024 * 1024), format: z.enum(["application/n-quads", "usl-rdf-dataset/v1"]),
    messageDigestAlgorithm: z.enum(["SHA256", "SHA384"]), limits: canonicalLimitsSchema }).parse(workerData)
  const { limits } = input
  const originals = new Map<string, { inputLabel: string; scope: string | null }>(), quads = new Map<string, NativeQuad>()
  let parsedQuads = 0
  const remember = (label: string, original: { inputLabel: string; scope: string | null }) => {
    if (!originals.has(label)) {
      if (originals.size >= limits.maxBlankNodes) reject("BLANK_NODE_LIMIT")
      originals.set(label, original)
    }
  }
  const add = (q: NativeQuad) => {
    if (++parsedQuads > limits.maxQuads) reject("QUAD_LIMIT")
    quads.set(JSON.stringify(q), q)
  }
  if (input.format === "application/n-quads") {
    if (Buffer.byteLength(input.text) > limits.maxInputBytes) reject("INPUT_LIMIT")
    const flat = (t: Term): NativeTerm => {
      const value = unicode.parse(t.value)
      if (t.termType === "NamedNode") return { termType: "NamedNode", value: iri.parse(value) }
      if (t.termType === "BlankNode") {
        if (value.length > 4096) reject("BLANK_LABEL_LIMIT")
        remember(value, { inputLabel: value, scope: null }); return { termType: "BlankNode", value }
      }
      if (t.termType === "DefaultGraph") return { termType: "DefaultGraph", value: "" }
      if (t.termType === "Literal") {
        if ("direction" in t && t.direction) reject("RDF12_UNSUPPORTED")
        return { termType: "Literal", value, datatype: { termType: "NamedNode", value: iri.parse(t.datatype.value) }, language: t.language }
      }
      return reject("RDF_TERM_UNSUPPORTED")
    }
    const options: ParserOptions & { version: string; maxTripleTermDepth: number } = { format: "N-Quads", blankNodePrefix: "", version: "1.1", maxTripleTermDepth: 0,
      factory: { ...DataFactory,
        literal: (value, tag) => {
          if (typeof tag === "string") return caseLiteral(value, tag)
          if (tag && !("termType" in tag)) return reject("RDF12_UNSUPPORTED")
          return DataFactory.literal(value, tag)
        },
        quad: (...parts: Parameters<typeof DataFactory.quad>) => {
          const q = DataFactory.quad(parts[0] as Quad["subject"], parts[1] as Quad["predicate"], parts[2] as Quad["object"], parts[3] as Quad["graph"])
          add({ subject: flat(q.subject), predicate: flat(q.predicate), object: flat(q.object), graph: flat(q.graph) }); return q
        },
      } }
    // Pinned N3 observer overload is newer than its TypeScript declarations.
    const parser = new Parser(options) as unknown as { parse(text: string, observers: { onToken: (token: { type: string }) => void }): unknown }
    parser.parse(input.text, { onToken(t) { if (["<<", "<<(", "{|", "dircode", "VERSION", "@version", "{", "}"].includes(t.type)) reject("RDF12_OR_NON_NQUADS_UNSUPPORTED") } })
  } else {
    if (Buffer.byteLength(input.text) > limits.maxIntermediateBytes) reject("INTERMEDIATE_LIMIT")
    const d = dataset(parseData(input.text), limits.maxQuads); rejectEmptyNamedGraphs(d)
    const labels = new Map<string, string>()
    const flat = (t: RdfTerm | RdfGraph): NativeTerm => {
      if (t.termType === "BlankNode") {
        const key = JSON.stringify([t.scope, t.value]); let label = labels.get(key)
        if (!label) { label = "b" + labels.size; labels.set(key, label); remember(label, { inputLabel: t.value, scope: t.scope }) }
        return { termType: "BlankNode", value: label }
      }
      if (t.termType === "Literal") return { termType: "Literal", value: t.value, language: t.language, datatype: { termType: "NamedNode", value: t.datatype } }
      return { termType: t.termType, value: t.value }
    }
    for (const q of d.quads) add({ subject: flat(q.subject), predicate: flat(q.predicate), object: flat(q.object), graph: flat(q.graph) })
  }
  const canonicalIdMap = new Map<string, string>()
  const { canonicalNQuads, deepIterations } = await canonicalizeOrdered([...quads.values()], { messageDigestAlgorithm: input.messageDigestAlgorithm,
    canonicalIdMap, maxDeepIterations: limits.maxDeepIterations, signal: AbortSignal.timeout(limits.timeoutMs) })
  if (canonicalIdMap.size !== originals.size) reject("INCOMPLETE_CANONICAL_MAP")
  const blankNodeMap: CanonicalBlankMapping[] = [...originals].map(([label, source]) => {
    const canonicalLabel = canonicalIdMap.get(label)
    if (!canonicalLabel) return reject("INCOMPLETE_CANONICAL_MAP")
    return { ...source, canonicalLabel }
  }).sort((a, b) => { const x = JSON.stringify([a.scope, a.inputLabel]), y = JSON.stringify([b.scope, b.inputLabel]); return x < y ? -1 : x > y ? 1 : 0 })
  const output = JSON.stringify({ status: "OK", value: { canonicalNQuads, blankNodeMap, parsedQuads, uniqueQuads: quads.size, blankNodes: originals.size, deepIterations,
    runtime: { node: process.versions.node, heapLimitBytes: getHeapStatistics().heap_size_limit } } })
  if (Buffer.byteLength(output) > limits.maxOutputBytes) reject("OUTPUT_LIMIT")
  parentPort!.postMessage(output)
}
await main().catch(e => {
  const issue = e instanceof InterchangeError ? { code: e.code, at: e.at, detail: e.message } : e instanceof z.ZodError ?
    { code: "INVALID_DATA", at: "/" + e.issues[0]?.path.join("/"), detail: e.issues[0]?.message ?? "invalid data" } :
    { code: e instanceof Error && e.message.startsWith("Maximum deep iterations exceeded") ? "CANONICALIZATION_BUDGET" :
      e instanceof Error && e.message.startsWith("Abort signal received") ? "TIMEOUT" : "SYNTAX_OR_CANONICALIZATION_ERROR", at: "/", detail: e instanceof Error ? e.message : "processor error" }
  parentPort!.postMessage(JSON.stringify({ status: "REJECTED", issues: [{ ...issue, at: issue.at.slice(0, 512), detail: issue.detail.slice(0, 512) }] }))
})
