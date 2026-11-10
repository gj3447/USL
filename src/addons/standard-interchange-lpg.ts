/** An explicit LPG-to-RDF vocabulary; these are domain facts, not USL registrations. */
import { z } from "zod"
import { DEFAULT_GRAPH, RDF, XSD, dataset, iri, key, parseData, reject, unicode, type RdfDataset, type RdfQuad, type RdfSubject, type RdfTerm } from "./standard-interchange-model.js"

const id = unicode.min(1).max(2048), jsonValidator = z.json()
// Zod's record parser intentionally omits __proto__. Validate JSON without
// taking that transformed output: an LPG property name is domain data.
const json = z.custom<z.infer<typeof jsonValidator>>(v => jsonValidator.safeParse(v).success)
const labels = z.array(id).max(256), properties = z.custom<Record<string, z.infer<typeof jsonValidator>>>(v =>
  v !== null && typeof v === "object" && !Array.isArray(v) && Object.entries(v).every(([k, value]) => id.safeParse(k).success && jsonValidator.safeParse(value).success))
const nodeSchema = z.strictObject({ id, labels, properties, provenance: json })
const relationSchema = nodeSchema.extend({ roles: z.array(z.strictObject({ name: id, node: id, ordinal: z.number().int().nonnegative().max(10000) })).min(1).max(256) })
const lpgSchema = z.strictObject({ schema: z.literal("usl-domain-lpg/v1"), namespace: iri, nodes: z.array(nodeSchema).max(10000),
  relations: z.array(relationSchema).max(10000), provenance: json })
export type DomainPropertyGraph = z.infer<typeof lpgSchema>
const V = "urn:usl:domain-lpg:v1:", PROPERTY = V + "property:"
const nn = (value: string) => ({ termType: "NamedNode", value } as const)
const text = (value: string) => ({ termType: "Literal", value, datatype: XSD + "string", language: "" } as const)
const jsonTerm = (value: unknown) => ({ termType: "Literal", value: canonical(value), datatype: RDF + "JSON", language: "" } as const)
const integer = (value: number) => ({ termType: "Literal", value: String(value), datatype: XSD + "integer", language: "" } as const)
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
  if (value !== null && typeof value === "object") return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical((value as Record<string, unknown>)[k])).join(",") + "}"
  return JSON.stringify(value)
}
const encoded = (value: string): string => Buffer.from(value).toString("base64url")
const entity = (namespace: string, kind: "node" | "relation", id: string): string => V + "scope:" + encoded(namespace) + ":" + kind + ":" + encoded(id)

function parseLpg(input: unknown): DomainPropertyGraph {
  const lpg = lpgSchema.parse(input), nodes = new Set(lpg.nodes.map(n => n.id))
  if (nodes.size !== lpg.nodes.length || new Set(lpg.relations.map(r => r.id)).size !== lpg.relations.length) reject("DUPLICATE_LPG_ID")
  lpg.relations.forEach((r, i) => {
    if (new Set(r.roles.map(x => x.ordinal)).size !== r.roles.length) reject("DUPLICATE_ROLE_ORDINAL", `/relations/${i}/roles`)
    r.roles.forEach((role, j) => { if (!nodes.has(role.node)) reject("UNKNOWN_ROLE_NODE", `/relations/${i}/roles/${j}/node`) })
  })
  return lpg
}

export function lpgToRdf(input: unknown, maxQuads: number): RdfDataset {
  const lpg = parseLpg(input), quads: RdfQuad[] = []
  const root = V + "dataset:" + encoded(lpg.namespace)
  const add = (s: string, p: string, object: RdfTerm) => {
    if (quads.length >= maxQuads) reject("QUAD_LIMIT")
    quads.push({ subject: nn(s), predicate: nn(p), object, graph: DEFAULT_GRAPH })
  }
  add(root, RDF + "type", nn(V + "Dataset")); add(root, V + "namespace", nn(lpg.namespace)); add(root, V + "provenance", jsonTerm(lpg.provenance))
  const addEntity = (kind: "node" | "relation", n: DomainPropertyGraph["nodes"][number], index: number): string => {
    const s = entity(lpg.namespace, kind, n.id)
    add(root, V + kind, nn(s)); add(s, RDF + "type", nn(V + kind)); add(s, V + "id", text(n.id))
    add(s, V + "position", integer(index)); add(s, V + "labels", jsonTerm(n.labels)); add(s, V + "provenance", jsonTerm(n.provenance))
    Object.entries(n.properties).sort(([a], [b]) => a < b ? -1 : 1).forEach(([k, v]) => add(s, PROPERTY + encoded(k), jsonTerm(v)))
    return s
  }
  lpg.nodes.forEach((n, i) => addEntity("node", n, i))
  lpg.relations.forEach((r, i) => {
    const s = addEntity("relation", r, i)
    r.roles.forEach((role, j) => {
      const rs = s + ":role:" + j
      add(s, V + "role", nn(rs)); add(rs, V + "position", integer(j)); add(rs, V + "name", text(role.name))
      add(rs, V + "node", nn(entity(lpg.namespace, "node", role.node))); add(rs, V + "ordinal", integer(role.ordinal))
    })
  })
  return dataset({ schema: "usl-rdf-dataset/v1", quads, graphs: [DEFAULT_GRAPH], blankNodeScopes: [] }, maxQuads)
}

/** Decode only this mapping. Re-encoding accounts for every quad; extensions are never discarded. */
export function rdfToLpg(input: unknown, maxQuads: number): DomainPropertyGraph {
  const d = dataset(input, maxQuads)
  if (d.graphs.length !== 1 || d.quads.some(q => q.graph.termType !== "DefaultGraph" || q.subject.termType !== "NamedNode")) reject("LPG_MAPPING_GRAPH_OR_TERM")
  const roots = d.quads.filter(q => q.predicate.value === RDF + "type" && q.object.termType === "NamedNode" && q.object.value === V + "Dataset")
  if (roots.length !== 1) reject("LPG_MAPPING_NAMESPACE", "/quads", "Exactly one domain LPG namespace is required")
  const root = roots[0]!.subject.value
  const rows = new Map<string, Map<string, RdfTerm[]>>()
  for (const q of d.quads) {
    const row = rows.get(q.subject.value) ?? new Map<string, RdfTerm[]>(); rows.set(q.subject.value, row)
    const values = row.get(q.predicate.value) ?? []; row.set(q.predicate.value, values); values.push(q.object)
  }
  const all = (s: string, p: string) => rows.get(s)?.get(p) ?? []
  const one = (s: string, p: string): RdfTerm => { const a = all(s, p); if (a.length !== 1) return reject("LPG_MAPPING_CARDINALITY", s + " " + p); return a[0]! }
  const literal = (s: string, p: string, datatype: string): string => {
    const v = one(s, p); if (v.termType !== "Literal" || v.datatype !== datatype || v.language) return reject("LPG_MAPPING_LITERAL", s + " " + p)
    return v.value
  }
  const number = (s: string, p: string): number => {
    const v = literal(s, p, XSD + "integer"); if (!/^(?:0|[1-9][0-9]*)$/.test(v) || !Number.isSafeInteger(Number(v))) return reject("LPG_MAPPING_ORDINAL", s + " " + p)
    return Number(v)
  }
  const name = (t: RdfTerm): string => { if (t.termType !== "NamedNode") return reject("LPG_MAPPING_IRI"); return t.value }
  const ordered = (s: string, p: string): string[] => {
    const a = all(s, p).map(name).sort((a, b) => number(a, V + "position") - number(b, V + "position"))
    if (a.some((n, i) => number(n, V + "position") !== i)) reject("LPG_MAPPING_POSITION", s + " " + p)
    return a
  }
  const decodeEntity = (s: string) => {
    const properties: Record<string, unknown> = Object.create(null)
    for (const p of rows.get(s)?.keys() ?? []) if (p.startsWith(PROPERTY)) {
      const k = Buffer.from(p.slice(PROPERTY.length), "base64url").toString("utf8")
      if (!k || PROPERTY + encoded(k) !== p) reject("LPG_PROPERTY_KEY_ENCODING", p)
      properties[k] = parseData(literal(s, p, RDF + "JSON"))
    }
    return { id: literal(s, V + "id", XSD + "string"), labels: parseData(literal(s, V + "labels", RDF + "JSON")),
      properties, provenance: parseData(literal(s, V + "provenance", RDF + "JSON")) }
  }
  const inputLpg = { schema: "usl-domain-lpg/v1", namespace: name(one(root, V + "namespace")), provenance: parseData(literal(root, V + "provenance", RDF + "JSON")),
    nodes: ordered(root, V + "node").map(decodeEntity),
    relations: ordered(root, V + "relation").map(s => ({ ...decodeEntity(s), roles: ordered(s, V + "role").map(r => ({
      name: literal(r, V + "name", XSD + "string"), ordinal: number(r, V + "ordinal"),
      node: literal(name(one(r, V + "node")), V + "id", XSD + "string"),
    })) })) }
  const lpg = parseLpg(inputLpg), roundtrip = lpgToRdf(lpg, maxQuads), expected = new Set(roundtrip.quads.map(key)), original = new Set(d.quads.map(key))
  d.quads.forEach((q, i) => { if (!expected.has(key(q))) reject("UNACCOUNTED_DOMAIN_QUAD", "/quads/" + i) })
  if (roundtrip.quads.some(q => !original.has(key(q)))) reject("INCOMPLETE_LPG_MAPPING")
  return lpg
}
