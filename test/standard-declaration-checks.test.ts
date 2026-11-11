/**
 * CP20: executable versions of check:jsonld-export, check:prov and check:practice.
 * JSON-LD is parsed by an independent processor (RDFLib) rather than by USL itself.
 */
import assert from "node:assert/strict"
import { test, before, after } from "node:test"
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { Either } from "effect"
import { resourceGraphJsonLd } from "../src/integrations/resource-graph.js"
import { digestSource } from "../src/language/digest.js"
import { contractDigest } from "../src/contract-core.js"
import { buildEngineeringReviewGraph, engineeringReceiptSchema, parseEngineeringCatalog, reviewControlStatus } from "../src/engineering-review.js"
import { holdPythonEngineRuntime } from "./python-engine-runtime-fixture.js"

let python: string, runtime: Awaited<ReturnType<typeof holdPythonEngineRuntime>> | undefined
before(async () => { runtime = await holdPythonEngineRuntime(); python = runtime.executable })
after(async () => { await runtime?.close() })

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", PROV = "http://www.w3.org/ns/prov#", USL = "urn:usl:vocab:"
type Triple = [string, string, string]
/** RDFLib parse of a JSON-LD document; terms are N-Triples strings. */
function parse(doc: unknown): Triple[] {
  const script = "import sys,json\nfrom rdflib import Graph\ng=Graph().parse(data=sys.stdin.read(),format='json-ld')\nprint(json.dumps(sorted([[s.n3(),p.n3(),o.n3()] for s,p,o in g])))"
  const r = spawnSync(python, ["-I", "-B", "-c", script], { input: JSON.stringify(doc), encoding: "utf8", timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const iri = (t: string) => t.startsWith("<") ? t.slice(1, -1) : null
const fixtureText = readFileSync(new URL("../examples/fixtures/resource-graph.json", import.meta.url), "utf8")
const exported = (text: string, namespace = "check") => Either.getOrThrow(resourceGraphJsonLd(text, { namespace }))

/** The declaration projection must never assert a link as a domain triple. */
function directDomainTriples(triples: readonly Triple[], namespace: string, meanings: readonly string[]): Triple[] {
  const resource = `urn:usl:${namespace}:resource:`, meaning = `urn:usl:${namespace}:meaning:`
  return triples.filter(([s, p, o]) => {
    const subject = iri(s), predicate = iri(p)!, object = iri(o)
    return predicate.startsWith(meaning) || meanings.includes(predicate) || (subject?.startsWith(resource) && object?.startsWith(resource))
  })
}

test("check:jsonld-export: an independent parser reads links as declarations, never as domain triples", () => {
  const graph = JSON.parse(fixtureText), triples = parse(exported(fixtureText))
  assert.ok(triples.length > 50)
  assert.deepEqual(directDomainTriples(triples, "check", graph.meanings.map((m: { id: string }) => m.id)), [])
  const links = triples.filter(([, p, o]) => p === `<${RDF_TYPE}>` && o === `<${USL}Link>`).map(([s]) => s)
  assert.equal(links.length, graph.links.length)
  for (const link of links) {
    assert.deepEqual(triples.filter(([s, p]) => s === link && p === `<${USL}status>`).map(t => t[2]), ['"DECLARED"'])
    assert.equal(triples.filter(([s, p]) => s === link && p === `<${USL}meaning>`).length, 1)
  }
  // Known-wrong control: a forged export that adds the domain triple is detected by the same check.
  const doc = exported(fixtureText) as { "@graph": object[] }, [first] = graph.links, [a, b] = first.participants.map((x: { resource: string }) => x.resource)
  const forged = { ...doc, "@graph": [...doc["@graph"], { "@id": `urn:usl:check:resource:${encodeURIComponent(a)}`, [`urn:usl:check:meaning:${encodeURIComponent(first.meaning)}`]: { "@id": `urn:usl:check:resource:${encodeURIComponent(b)}` } }] }
  assert.equal(directDomainTriples(parse(forged), "check", []).length, 1)
})

test("check:prov: derivation, generation and attribution come only from the source graph; nothing is promoted", () => {
  const graph = JSON.parse(fixtureText)
  graph.resources[0].metadata = { authority: "SECONDARY_AI", note: "AI interpretation" }
  const plain = JSON.stringify(graph), plainTriples = parse(exported(plain))
  const snapshot = `<urn:usl:source:${digestSource(plain).slice(7)}>`
  assert.ok(plainTriples.some(([s, p, o]) => s === snapshot && p === `<${RDF_TYPE}>` && o === `<${PROV}Entity>`))
  assert.ok(plainTriples.some(([s, p, o]) => s === snapshot && p === `<${USL}sourceDigest>` && o === `"${digestSource(plain)}"`))
  const links = plainTriples.filter(([, p, o]) => p === `<${RDF_TYPE}>` && o === `<${USL}Link>`).map(([s]) => s)
  for (const link of links) assert.ok(plainTriples.some(([s, p, o]) => s === link && p === `<${PROV}wasDerivedFrom>` && o === snapshot))
  // Without declared provenance there is no generating activity, agent, time or extra PROV class.
  const invented = plainTriples.filter(([, p, o]) => [`<${PROV}wasGeneratedBy>`, `<${PROV}wasAttributedTo>`, `<${PROV}generatedAtTime>`].includes(p) ||
    (p === `<${RDF_TYPE}>` && [`<${PROV}Activity>`, `<${PROV}Agent>`].includes(o)))
  assert.deepEqual(invented, [])
  // The AI interpretation keeps its own authority; the link stays a declaration, not an observation.
  const metadata = plainTriples.find(([s, p]) => s === `<urn:usl:check:resource:${encodeURIComponent(graph.resources[0].id)}>` && p === `<${USL}metadata>`)!
  assert.match(metadata[2], /SECONDARY_AI/); assert.doesNotMatch(metadata[2], /USER_PRIMARY|OBSERVED/)
  assert.ok(!plainTriples.some(([, p, o]) => p === `<${USL}status>` && o !== '"DECLARED"'))

  // Declared provenance is carried exactly, on links only.
  graph.provenance = { sources: [graph.resources[1].id], activity: graph.resources[4].id, agent: graph.resources[11].id }
  const declared = JSON.stringify(graph), triples = parse(exported(declared)), ref = (id: string) => `<urn:usl:check:resource:${encodeURIComponent(id)}>`
  const object = (s: string, p: string) => triples.filter(t => t[0] === s && t[1] === `<${PROV}${p}>`).map(t => t[2]).sort()
  for (const link of triples.filter(([, p, o]) => p === `<${RDF_TYPE}>` && o === `<${USL}Link>`).map(([s]) => s)) {
    assert.deepEqual(object(link, "wasDerivedFrom"), [`<urn:usl:source:${digestSource(declared).slice(7)}>`, ref(graph.resources[1].id)].sort())
    assert.deepEqual(object(link, "wasGeneratedBy"), [ref(graph.resources[4].id)])
    assert.deepEqual(object(link, "wasAttributedTo"), [ref(graph.resources[11].id)])
  }
  assert.ok(!triples.some(([s, p]) => s.startsWith("<urn:usl:check:resource:") && p.startsWith(`<${PROV}`)))
})

test("check:practice: local control results never become upstream execution or semantic truth", () => {
  const root = new URL("../", import.meta.url)
  const catalog = parseEngineeringCatalog(JSON.parse(readFileSync(new URL("research/engineering/catalog.json", root), "utf8")))
  const receipt = engineeringReceiptSchema.parse(JSON.parse(readFileSync(new URL("research/engineering/receipt.json", root), "utf8")))
  // The committed receipt matches current sources (the builder's own freshness rule).
  execFileSync(process.execPath, ["--import", "tsx", "scripts/build-engineering-review.ts", "--check"], { cwd: root, stdio: "pipe", timeout: 120000 })
  const pins = receipt.sourceDigests, statuses = reviewControlStatus(catalog, receipt, pins)
  assert.equal(statuses.length, catalog.controls.length)
  for (const s of statuses) { assert.equal(s.verification, "HOST_REPORTED_LOCAL_TESTS"); assert.equal(s.semanticTruth, "NOT_EVALUATED") }

  // Competency question: which recorded local checks support each control, from which run? Answered from graph links.
  const graph = buildEngineeringReviewGraph(catalog, receipt, pins)
  for (const control of catalog.controls) {
    const via = graph.links.filter(l => l.meaning === "urn:usl:engineering:checked_by" && l.participants.some(p => p.role === "control" && p.resource === `control:${control.id}`))
    assert.deepEqual(via.map(l => l.participants.find(p => p.role === "check")!.resource).sort(), control.checks.map(c => `check:${c}`).sort())
    assert.ok(via.every(l => l.participants.find(p => p.role === "run")!.resource === "review:run"))
    for (const id of control.checks) assert.equal(graph.resources.find(r => r.id === `check:${id}`)!.metadata!.status, receipt.checks.find(c => c.id === id)!.status)
  }
  for (const r of graph.resources.filter(r => ["urn:usl:engineering:Limitation", "urn:usl:engineering:VerificationRun"].includes(r.types[0]!))) assert.equal(r.metadata!.upstreamExecution, "NOT_TESTED")

  // Known-wrong inputs: a failed case, a changed source, a forged digest, an upstream claim and a larger graph.
  const reseal = (body: Omit<typeof receipt, "receiptDigest">) => ({ ...body, receiptDigest: contractDigest(body) })
  const { receiptDigest: _, ...body } = receipt, target = catalog.controls[0]!
  const failed = reseal({ ...body, checks: body.checks.map(c => c.id === target.checks[0] ? { ...c, status: "FAIL" as const } : c) })
  assert.equal(reviewControlStatus(catalog, failed, pins).find(s => s.id === target.id)!.status, "LOCAL_CHECKS_FAILED")
  const changed = { ...pins, [target.implementation[0]!]: "sha256:" + "0".repeat(64) }
  assert.equal(reviewControlStatus(catalog, receipt, changed).find(s => s.id === target.id)!.status, "STALE")
  assert.throws(() => reviewControlStatus(catalog, { ...receipt, checks: failed.checks }, pins), /receipt digest mismatch/)
  assert.throws(() => reviewControlStatus(catalog, reseal({ ...body, upstreamExecution: "PASSED" as never }), pins))
  const larger = { ...catalog, technologies: [...catalog.technologies, { ...catalog.technologies[0]!, id: "S99", title: "Added technology" }] }
  const grown = buildEngineeringReviewGraph(larger, receipt, pins)
  assert.ok(grown.resources.length > graph.resources.length)
  assert.ok(reviewControlStatus(larger, receipt, pins).every(s => s.status === "STALE"), "a catalog change must not keep a PASS status")
  assert.ok(grown.resources.every(r => r.metadata?.upstreamExecution === undefined || r.metadata.upstreamExecution === "NOT_TESTED"))
})
