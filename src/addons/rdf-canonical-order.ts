/**
 * RDFC-1.0 Unicode code-point ordering adapter for rdf-canonize 5.0.0.
 * The first-degree method is adapted from Digital Bazaar's RDFC10.js,
 * Copyright (c) 2016-2023 Digital Bazaar, Inc. All rights reserved.
 * BSD-3-Clause terms: licenses/rdf-canonize-BSD-3-Clause.txt.
 * No installed dependency or global Array prototype is modified.
 */
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
export type CanonicalTerm = { termType: "NamedNode" | "BlankNode" | "Literal" | "DefaultGraph"; value: string; language?: string; datatype?: { termType: "NamedNode"; value: string } }
export type CanonicalQuad = { subject: CanonicalTerm; predicate: CanonicalTerm; object: CanonicalTerm; graph: CanonicalTerm }
interface Digest { update(text: string): void; digest(): string | Promise<string> }
interface Core {
  blankNodeInfo: Map<string, { quads: Set<CanonicalQuad>; hash?: string }>
  remainingDeepIterations: number
  createMessageDigest(): Digest
  modifyFirstDegreeComponent(id: string, term: CanonicalTerm, position: string): CanonicalTerm
  hashFirstDegreeQuads(id: string): Promise<string>
  main(dataset: CanonicalQuad[]): Promise<string>
}
interface Options { messageDigestAlgorithm: string; maxDeepIterations: number; canonicalIdMap: Map<string, string>; signal: AbortSignal }
// tsImport adds a query to the source URL. CJS dependencies must resolve from
// the actual filename so that built-ins cannot acquire that loader namespace.
const require = createRequire(fileURLToPath(import.meta.url))
const Core5 = require("rdf-canonize/lib/RDFC10") as new (options: Options) => Core
const serialize = (require("rdf-canonize").NQuads as {
  serializeQuadComponents(s: CanonicalTerm, p: CanonicalTerm, o: CanonicalTerm, g: CanonicalTerm): string
}).serializeQuadComponents
// Valid UTF-8 byte ordering equals Unicode code-point ordering (RDFC section 3.1).
const ordered = (lines: string[]) => lines.map(text => ({ text, bytes: Buffer.from(text) }))
  .sort((a, b) => Buffer.compare(a.bytes, b.bytes)).map(x => x.text)
class OrderedCore extends Core5 {
  override async hashFirstDegreeQuads(id: string): Promise<string> {
    const info = this.blankNodeInfo.get(id)!
    const lines = [...info.quads].map(q => serialize(
      this.modifyFirstDegreeComponent(id, q.subject, "subject"), q.predicate,
      this.modifyFirstDegreeComponent(id, q.object, "object"), this.modifyFirstDegreeComponent(id, q.graph, "graph")))
    const md = this.createMessageDigest()
    for (const line of ordered(lines)) md.update(line)
    info.hash = await md.digest()
    return info.hash
  }
}
export async function canonicalizeOrdered(dataset: CanonicalQuad[], options: Options) {
  const core = new OrderedCore(options), raw = await core.main(dataset)
  const lines = raw.split("\n").filter(line => line.length > 0)
  return { canonicalNQuads: lines.length ? ordered(lines).join("\n") + "\n" : "", deepIterations: options.maxDeepIterations - core.remainingDeepIterations }
}
