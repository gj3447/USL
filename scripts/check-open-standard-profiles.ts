/** Verify the unresolved registry decisions and measure the RDF 1.1 reader against the pinned RDF 1.2 syntax group. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Parser, Store } from "n3"
import { contractDigest } from "../src/contract-core.js"
import { evaluateStandardProfile, parseStandardProfileRegistry } from "../src/addons/standard-profiles.js"
import { createStandardInterchange } from "../src/addons/standard-interchange.js"

const location = process.argv[2]
if (!location || process.argv.length !== 3) throw new Error("usage: check-open-standard-profiles.ts --fetch | CORPUS_DIRECTORY")
const loadJson = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"))
const registryBytes = await readFile(new URL("../research/standard-profiles/registry.json", import.meta.url))
const registry = parseStandardProfileRegistry(JSON.parse(registryBytes.toString("utf8")))
const receipt = await loadJson("../research/completion-execution/standard-profiles.json")
assert.equal(receipt.registry.byteDigest, "sha256:" + createHash("sha256").update(registryBytes).digest("hex"))
const open = receipt.items.filter((item: { verdict: string }) => item.verdict === "NOT_ESTABLISHED")
const registryDigest = contractDigest(registry)
const held = new Map<string, string>()
for (const selection of registry.active) {
  const profile = registry.profiles.find(p => p.digest === selection.profileDigest)!
  if (profile.disposition !== "RESEARCH_REQUIRED") continue
  assert.equal(profile.engine.kind, "NONE")
  assert.deepEqual(profile.support.routes, [])
  const result = evaluateStandardProfile(registry, { schema: "usl-standard-profile-request/v1", registryDigest, ...selection,
    operation: "query", inputSyntax: "unknown-input", outputSyntax: "unknown-output",
    declaredResources: { inputBytes: 32, outputBytes: 32, items: 1, durationMs: 100 } })
  assert.equal(result.status, "HOLD")
  assert.ok(result.reasons.includes("RESEARCH_REQUIRED"))
  assert.equal(result.actualExecution, "NOT_PERFORMED")
  held.set(selection.coverageId, selection.profileDigest)
}
assert.ok(held.size > 0, "expected an unresolved cohort")
assert.equal(open.length, held.size)
assert.deepEqual(held, new Map(open.map((i: { coverageId: string; profileDigest: string }) => [i.coverageId, i.profileDigest])))

const revision = "5d724d7c47aa213e62d396e914093b80c734fb34"
const base = `https://raw.githubusercontent.com/w3c/rdf-tests/${revision}/rdf/rdf12/rdf-n-triples/syntax/`
async function read(name: string): Promise<Buffer> {
  if (location !== "--fetch") return readFile(join(location!, name))
  const response = await fetch(base + name, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`W3C corpus HTTP ${response.status} for ${name}`)
  return Buffer.from(await response.arrayBuffer())
}
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest()
const manifest = await read("manifest.ttl")
assert.equal(sha(manifest).toString("hex"), "803555bd26c55cf6889324feccc606942a0b434ff5d9412df76d37086a384e53")
const store = new Store(new Parser({ baseIRI: base + "manifest.ttl" }).parse(manifest.toString("utf8")))
const mf = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#"
const rdft = "http://www.w3.org/ns/rdftest#"
const list = store.getQuads(null, mf + "entries", null, null)
assert.equal(list.length, 1)
const entries = store.extractLists()[list[0]!.object.value]!
const cases = []
const files = new Map([["manifest.ttl", manifest]])
for (const entry of entries) {
  const actions = store.getObjects(entry, mf + "action", null)
  const types = store.getObjects(entry, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", null)
  assert.equal(actions.length, 1)
  assert.equal(types.length, 1)
  const uri = actions[0]!.value, type = types[0]!.value
  assert.ok(uri.startsWith(base))
  const name = uri.slice(base.length)
  assert.match(name, /^[\w-]+\.nt$/)
  assert.ok(!files.has(name))
  assert.ok(type === rdft + "TestNTriplesPositiveSyntax" || type === rdft + "TestNTriplesNegativeSyntax")
  const bytes = await read(name)
  files.set(name, bytes)
  cases.push({ name, text: bytes.toString("utf8"), positive: type === rdft + "TestNTriplesPositiveSyntax" })
}
assert.equal(cases.length, 34)
assert.equal(cases.filter(c => c.positive).length, 8)
const digest = createHash("sha256")
for (const name of [...files.keys()].sort()) digest.update(name + "\0").update(sha(files.get(name)!))
assert.equal(digest.digest("hex"), "fdfdbf7f77a3135e0e6fafb312b2d1ec732ac6efc54401b95d89ad1578f2ee2a")

const engine = createStandardInterchange({ maxRequests: 36, maxInputBytes: 4096, maxOutputBytes: 131072, maxTotalTimeMs: 200_000 })
const parse = (text: string) => engine.run({ operation: "read-rdf", syntax: "N-Triples", blankNodeScope: "urn:fixture:rdf-syntax", text })
const control = await parse("<urn:s> <urn:p> <urn:o> .")
assert.ok(control.status === "OK" && control.value.kind === "dataset" && control.value.dataset.quads.length === 1)
const counts = { positiveAccepted: 0, positiveRejected: 0, negativeAccepted: 0, negativeRejected: 0 }
for (const item of cases) {
  const result = await parse(item.text)
  if (result.status === "OK") counts[item.positive ? "positiveAccepted" : "negativeAccepted"]++
  else {
    const issue = result.issues[0]!
    assert.ok(["RDF12_OR_STAR_UNSUPPORTED", "RDF12_DIRECTION_UNSUPPORTED", "SYNTAX_OR_PROCESSOR_ERROR"].includes(issue.code),
      `${item.name}: inconclusive execution (${issue.code})`)
    counts[item.positive ? "positiveRejected" : "negativeRejected"]++
  }
}
console.log(JSON.stringify({ registryRevision: registry.revision, held: held.size, corpusRevision: revision, rdf11Control: "PASS", ...counts }))
assert.equal(counts.negativeAccepted, 0, "invalid N-Triples accepted")
