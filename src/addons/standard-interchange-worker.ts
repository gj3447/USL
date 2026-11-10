/** Private executable. A fresh process owns all parser/context caches for one request. */
import { getHeapStatistics } from "node:v8"
import { parentPort, workerData } from "node:worker_threads"
import { DataFactory, Parser, Writer, type Quad, type Term, type ParserOptions } from "n3"
import jsonld from "jsonld"
import { z } from "zod"
import { contractDigest } from "../contract-core.js"
import { lpgToRdf, rdfToLpg } from "./standard-interchange-lpg.js"
import { bytesDigest, dataset, DEFAULT_GRAPH, InterchangeError, iri, key, limitsSchema, MAX_WIRE_BYTES, parseData, reject, RDF,
  rejectEmptyNamedGraphs, requestSchema, type InterchangeRequest, type InterchangeValue, type RdfDataset, type RdfGraph, type RdfQuad, type RdfSubject, type RdfTerm } from "./standard-interchange-model.js"

function fromQuads(quads: readonly Quad[], scope: string, maxQuads: number, sourceDigest: string): RdfDataset {
  if (quads.length > maxQuads) reject("QUAD_LIMIT")
  const term = (t: Term): RdfTerm | RdfGraph => {
    switch (t.termType) {
      case "NamedNode": return { termType: "NamedNode", value: t.value }
      case "BlankNode": return { termType: "BlankNode", value: t.value, scope }
      case "DefaultGraph": return DEFAULT_GRAPH
      case "Literal":
        if ("direction" in t && t.direction) reject("RDF12_DIRECTION_UNSUPPORTED")
        return { termType: "Literal", value: t.value, datatype: t.datatype.value, language: t.language ?? "" }
      default: return reject("RDF_TERM_UNSUPPORTED")
    }
  }
  const result = new Map<string, RdfQuad>(), graphs = new Map<string, RdfGraph>([[key(DEFAULT_GRAPH), DEFAULT_GRAPH]])
  for (const q of quads) {
    const converted = { subject: term(q.subject), predicate: term(q.predicate), object: term(q.object), graph: term(q.graph) } as RdfQuad
    result.set(key(converted), converted); graphs.set(key(converted.graph), converted.graph)
  }
  const hasBlank = [...result.values()].some(q => [q.subject, q.object, q.graph].some(t => t.termType === "BlankNode"))
  return dataset({ schema: "usl-rdf-dataset/v1", quads: [...result.values()], graphs: [...graphs.values()],
    blankNodeScopes: hasBlank ? [{ scope, sourceDigest }] : [] }, maxQuads)
}

function parseRdf(r: Extract<InterchangeRequest, { operation: "read-rdf" }>, maxQuads: number): RdfDataset {
  let emitted = 0, blockCount: number | null = null
  const prefixes = new Map<string, string>()
  const options: ParserOptions & { version: string; maxTripleTermDepth: number } = { format: r.syntax, version: "1.1", maxTripleTermDepth: 0,
    blankNodePrefix: "source_", ...(r.baseIRI ? { baseIRI: r.baseIRI } : {}),
    factory: { ...DataFactory, quad: (...args: Parameters<typeof DataFactory.quad>) => {
      if (++emitted > maxQuads) reject("QUAD_LIMIT")
      if (blockCount !== null) blockCount++
      return DataFactory.quad(args[0] as Quad["subject"], args[1] as Quad["predicate"], args[2] as Quad["object"], args[3] as Quad["graph"])
    } } }
  // N3 2.13.12 supports synchronous named observers. @types/n3 1.26.6 lacks
  // onToken/onTokenEnd and the no-onQuad overload; this is the pinned adapter boundary.
  const parser = new Parser(options) as unknown as { parse(text: string, observers: {
    onToken: (t: { type: string }) => void; onTokenEnd: (t: { type: string }) => void;
    onPrefix: (prefix: string, node: { value: string }) => void;
  }): Quad[] }
  const quads = parser.parse(r.text, {
    onPrefix(prefix, node) {
      if (prefixes.has(prefix) && prefixes.get(prefix) !== node.value) reject("PREFIX_REBINDING", "/prefix/" + prefix)
      prefixes.set(prefix, node.value)
    },
    onToken(t) {
      if (["<<", "<<(", "{|", "dircode", "VERSION", "@version"].includes(t.type)) reject("RDF12_OR_STAR_UNSUPPORTED")
    },
    onTokenEnd(t) {
      if (t.type === "{") blockCount = 0
      if (t.type === "}") { if (blockCount === 0) reject("EMPTY_GRAPH_UNSUPPORTED", "/", "Empty TriG graph blocks require a separate graph-presence profile"); blockCount = null }
    },
  })
  return fromQuads(quads, r.blankNodeScope, maxQuads, bytesDigest(JSON.stringify(r)))
}

function toQuads(d: RdfDataset) {
  const blanks = new Map<string, { scope: string; value: string; label: string }>()
  const term = (t: RdfTerm | RdfGraph): Term => {
    if (t.termType === "NamedNode") return DataFactory.namedNode(t.value)
    if (t.termType === "DefaultGraph") return DataFactory.defaultGraph()
    if (t.termType === "Literal") return DataFactory.literal(t.value, t.language || DataFactory.namedNode(t.datatype))
    const k = key(t); let mapping = blanks.get(k)
    if (!mapping) { mapping = { scope: t.scope, value: t.value, label: "b" + blanks.size }; blanks.set(k, mapping) }
    return DataFactory.blankNode(mapping.label)
  }
  const quads = d.quads.map(q => DataFactory.quad(term(q.subject) as Quad["subject"], term(q.predicate) as Quad["predicate"],
    term(q.object) as Quad["object"], term(q.graph) as Quad["graph"]))
  return { quads, blankNodeMap: [...blanks.values()] }
}
async function writeRdf(d: RdfDataset, syntax: string) {
  rejectEmptyNamedGraphs(d)
  if ((syntax === "N-Triples" || syntax === "Turtle") && d.graphs.some(g => g.termType !== "DefaultGraph")) reject("NAMED_GRAPH_UNREPRESENTABLE")
  const { quads, blankNodeMap } = toQuads(d)
  const writer = new Writer({ format: syntax }); writer.addQuads(quads)
  const text = await new Promise<string>((resolve, reject) => writer.end((e, s) => e ? reject(e) : resolve(s ?? "")))
  return { kind: "rdf-text", text, blankNodeMap } as const
}

const keywords = new Set(["@base", "@container", "@context", "@direction", "@graph", "@id", "@import", "@included", "@index", "@json", "@language", "@list", "@nest", "@none", "@prefix", "@propagate", "@protected", "@reverse", "@set", "@type", "@value", "@version", "@vocab"])
function checkJsonLdCloneKeys(v: unknown, path = ""): void {
  if (v === null || typeof v !== "object") return
  for (const [k, child] of Object.entries(v)) {
    // jsonld.js 9.0.0 clones with assignment to {}, which loses this data key.
    if (k === "__proto__") reject("JSONLD_UNREPRESENTABLE_KEY", path + "/" + k)
    checkJsonLdCloneKeys(child, path + "/" + k)
  }
}
function inspectJsonLd(v: unknown, path = "", expanded = false, toRdf = false): void {
  if (path === "") checkJsonLdCloneKeys(v)
  if (Array.isArray(v)) { v.forEach((x, i) => inspectJsonLd(x, path + "/" + i, expanded, toRdf)); return }
  if (v === null || typeof v !== "object") return
  const obj = v as Record<string, unknown>
  for (const [k, child] of Object.entries(obj)) {
    if (k.startsWith("@") && !keywords.has(k)) reject("UNKNOWN_JSONLD_KEYWORD", path + "/" + k)
    if (expanded && k === "@graph" && Array.isArray(child) && child.length === 0) reject("EMPTY_GRAPH_UNSUPPORTED", path + "/@graph")
    if (toRdf && k === "@index") reject("JSONLD_INDEX_NOT_RDF", path + "/@index")
    // A JSON literal is domain JSON, not JSON-LD syntax.
    if (k === "@value" && obj["@type"] === "@json") continue
    inspectJsonLd(child, path + "/" + k, expanded, toRdf)
  }
}

async function processJsonLd(r: Extract<InterchangeRequest, { operation: "jsonld" }>, maxQuads: number): Promise<InterchangeValue> {
  const { digest, ...body } = r.policy
  if (digest !== r.expectedPolicyDigest || contractDigest(body) !== digest) reject("CONTEXT_POLICY_CHANGED")
  if (new Set(body.entries.map(e => e.url)).size !== body.entries.length) reject("DUPLICATE_CONTEXT_URL")
  const contexts = new Map<string, unknown>()
  for (const entry of body.entries) {
    if (bytesDigest(entry.document) !== entry.byteDigest) reject("CONTEXT_BYTES_CHANGED", entry.url)
    const doc = parseData(entry.document); inspectJsonLd(doc); contexts.set(entry.url, doc)
  }
  let loads = 0, loaderError: InterchangeError | undefined
  const options = { processingMode: "json-ld-1.1", safe: true, rdfDirection: "i18n-datatype", produceGeneralizedRdf: false,
    ...(r.baseIRI ? { base: r.baseIRI } : {}),
    eventHandler: ({ event }: { event: { code: string; message: string } }) => reject("JSONLD_WARNING", "/", event.code + ": " + event.message),
    documentLoader: async (url: string) => {
      if (++loads > 64 || !contexts.has(url)) {
        loaderError = new InterchangeError(loads > 64 ? "CONTEXT_LOAD_LIMIT" : "UNPINNED_CONTEXT", url); throw loaderError
      }
      return { contextUrl: null, documentUrl: url, document: structuredClone(contexts.get(url)) }
    },
  }
  // Current jsonld.js accepts these promise options; older DefinitelyTyped types
  // omit safe/processingMode/events/rdfDirection and describe a callback loader.
  const api = jsonld as unknown as {
    expand(input: unknown, options: object): Promise<unknown[]>;
    compact(input: unknown, context: unknown, options: object): Promise<unknown>;
    flatten(input: unknown, context: unknown, options: object): Promise<unknown>;
    toRDF(input: unknown, options: object): Promise<Quad[]>;
    fromRDF(input: string, options: object): Promise<unknown>;
    canonize(input: string, options: object): Promise<string>;
  }
  try {
    if (r.context !== undefined && r.action !== "compact" && r.action !== "flatten") reject("UNUSED_CONTEXT_ARGUMENT")
    if (r.action === "from-rdf") {
      const d = dataset(parseData(r.text), maxQuads), serialized = await writeRdf(d, "N-Quads")
      d.quads.forEach((q, i) => { if (q.object.termType === "Literal" && q.object.datatype === RDF + "JSON") checkJsonLdCloneKeys(parseData(q.object.value), `/quads/${i}/object/value`) })
      const document = await api.fromRDF(serialized.text, { ...options, format: "application/n-quads", useNativeTypes: false, useRdfType: false })
      // jsonld.js 9.0.0 fromRDF omits '_:' from blank graph @id values.
      // Restore only known serialized blank graph IDs; an absolute IRI cannot
      // collide with these generated labels. The dataset check below verifies it.
      const blankGraphs = new Set(d.graphs.filter(g => g.termType === "BlankNode").map(g => {
        const b = g as Extract<RdfGraph, { termType: "BlankNode" }>
        return serialized.blankNodeMap.find(m => m.scope === b.scope && m.value === b.value)?.label
      }))
      if (Array.isArray(document)) for (const node of document) {
        if (node !== null && typeof node === "object" && "@graph" in node && typeof node["@id"] === "string" && blankGraphs.has(node["@id"])) node["@id"] = "_:" + node["@id"]
      }
      // fromRDF can reinterpret rdf:JSON lexical forms or compact RDF lists.
      // Check the actual resulting RDF dataset, including blank-node structure.
      // This is an internal loss check, not a public RDFC digest/CP11 claim.
      const back = fromQuads(await api.toRDF(document, options), r.blankNodeScope, maxQuads, bytesDigest(JSON.stringify(r)))
      const backText = await writeRdf(back, "N-Quads")
      const canonicalOptions = { inputFormat: "application/n-quads", canonizeOptions: { algorithm: "RDFC-1.0", maxWorkFactor: 1 } }
      if (await api.canonize(serialized.text, canonicalOptions) !== await api.canonize(backText.text, canonicalOptions)) reject("RDF_ROUNDTRIP_LOSS", "/quads")
      return { kind: "jsonld", document }
    }
    const input = parseData(r.text)
    if (input === null || typeof input !== "object") reject("JSONLD_DOCUMENT_REQUIRED")
    inspectJsonLd(input)
    const expanded = await api.expand(input, options)
    inspectJsonLd(expanded, "", true, r.action === "to-rdf")
    if (r.action === "expand") return { kind: "jsonld", document: expanded }
    if (r.action === "to-rdf") {
      const quads = await api.toRDF(expanded, { ...options, skipExpansion: true })
      return { kind: "dataset", dataset: fromQuads(quads, r.blankNodeScope, maxQuads, bytesDigest(JSON.stringify(r))) }
    }
    if (r.action === "compact" && r.context === undefined) reject("COMPACTION_CONTEXT_REQUIRED")
    const context = r.context === undefined ? null : parseData(r.context); inspectJsonLd(context)
    const document = r.action === "compact" ? await api.compact(expanded, context, options) : await api.flatten(expanded, context, options)
    return { kind: "jsonld", document }
  } catch (e) { if (loaderError) throw loaderError; throw e }
}

async function main(): Promise<void> {
  const envelope: unknown = workerData
  if (envelope === null || typeof envelope !== "object" || !("request" in envelope) || !("limits" in envelope)) reject("INVALID_PROCESSOR_INPUT")
  const r = requestSchema.parse(envelope.request), limits = limitsSchema.parse(envelope.limits)
  if (Buffer.byteLength(r.text) > limits.maxInputBytes) reject("INPUT_LIMIT")
  let value: InterchangeValue
  switch (r.operation) {
    case "read-rdf": value = { kind: "dataset", dataset: parseRdf(r, limits.maxQuads) }; break
    case "write-rdf": value = await writeRdf(dataset(parseData(r.text), limits.maxQuads), r.syntax); break
    case "jsonld": value = await processJsonLd(r, limits.maxQuads); break
    case "lpg-to-rdf": value = { kind: "dataset", dataset: lpgToRdf(parseData(r.text), limits.maxQuads) }; break
    case "rdf-to-lpg": value = { kind: "lpg", document: rdfToLpg(parseData(r.text), limits.maxQuads) }; break
  }
  const output = JSON.stringify({ status: "OK", value, runtime: { node: process.versions.node, heapLimitBytes: getHeapStatistics().heap_size_limit } })
  if (Buffer.byteLength(output) > limits.maxOutputBytes) reject("OUTPUT_LIMIT")
  parentPort!.postMessage(output)
}
await main().catch(e => {
  const issue = e instanceof InterchangeError ? { code: e.code, at: e.at, detail: e.message } :
    e instanceof z.ZodError ? { code: "INVALID_DOMAIN_DATA", at: "/" + e.issues[0]?.path.join("/"), detail: e.issues[0]?.message ?? "invalid data" } :
      { code: "SYNTAX_OR_PROCESSOR_ERROR", at: "/", detail: e instanceof Error ? e.message : "processor error" }
  parentPort!.postMessage(JSON.stringify({ status: "REJECTED", issues: [{ ...issue, at: issue.at.slice(0, 512), detail: issue.detail.slice(0, 512) }] }))
})
