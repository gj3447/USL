import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"
import { createRdfCanonicalizer } from "../src/addons/rdf-canonical-digest.js"
import { interchangeByteDigest, pinInterchangeContexts } from "../src/addons/standard-interchange.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/rdf-canonical-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const blob = (path: string) => execFileSync("git", ["show", `${migration.sourceCommit}:${path}`], { maxBuffer: 8 * 1024 * 1024 })
const before = parseStandardProfileRegistry(JSON.parse(blob(registryPath).toString("utf8"))), ids = ["assessment:rdfc", "technology:S39"]
const current = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }
const request = (id: string, operation: string, extra: Record<string, unknown> = {}) => {
  const selected = registry.active.find(s => s.coverageId === id)!, route = current(id).support.routes.find(r => r.operation === operation)!
  return { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected, ...route,
    declaredResources: { inputBytes: 1024, outputBytes: 2048, items: 2, durationMs: 1000 }, ...extra }
}

test("CP11 profile history preserves all 90 prior definitions and pins the full official corpus transitively", () => {
  assert.equal(before.profiles.length, 90); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const added = ids.map(id => registry.profiles.find(p => p.coverageId === id && p.version === 2)!), inputs = [...before.inputs]
  for (const pin of added[0]!.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, ...added], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  for (const p of added) {
    assert.equal(p.engine.sourceCommit, migration.sourceCommit); assert.match(p.engine.versionPin!, /usl-codepoint-order-v1/)
    assert.equal(p.fullRequirementCompletion, "NOT_ESTABLISHED"); assert.equal(p.suite.executionForRegistryVersion, "NOT_RUN")
    assert.equal(p.suite.conformance, "NOT_ESTABLISHED_BY_REGISTRY")
  }
  const profile = added[0]!, hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  for (const pin of [...profile.engine.codePins, ...profile.lossReport.evidencePins]) assert.equal(hash(blob(pin.path)), pin.digest, pin.path)
  for (const name of ["rdf-canonical-order.ts", "rdf-canonical-worker.ts", "rdf-canonical-process.ts", "standard-interchange-worker.ts", "package-lock.json"]) {
    assert(profile.engine.codePins.some(p => p.path.endsWith(name)), name)
  }
  const corpusPath = "research/rdf-canonicalization/corpus.json"
  assert(profile.lossReport.evidencePins.some(p => p.path === corpusPath))
  const corpus = JSON.parse(blob(corpusPath).toString("utf8"))
  assert.equal(corpus.entries, 86); assert.equal(corpus.sources.length, 152)
  const manifest = JSON.parse(blob("research/rdf-canonicalization/fixtures/tests/manifest.jsonld").toString("utf8"))
  const required = new Set(["LICENSE.md", "tests/manifest.jsonld", ...manifest.entries.flatMap((e: { action: string; result?: string }) => ["tests/" + e.action, ...(e.result ? ["tests/" + e.result] : [])])])
  assert.deepEqual(new Set(corpus.sources.map((s: { path: string }) => s.path)), required)
  for (const s of corpus.sources) assert.equal(hash(blob("research/rdf-canonicalization/fixtures/" + s.path)), "sha256:" + s.sha256)
})

test("CP11 declarations do not turn a canonical digest into inference, identity, raw-byte verification or an execution grant", () => {
  for (const id of ids) {
    const r = request(id, "canonicalize.nquads"), matched = evaluateStandardProfile(registry, r)
    assert.equal(matched.status, "DECLARATION_MATCH"); assert.equal(matched.actualExecution, "NOT_PERFORMED")
    assert.equal(matched.authority, "NOT_GRANTED"); assert.equal(matched.semanticTruth, "NOT_EVALUATED")
    for (const extra of [{ operation: "contractDigest" }, { operation: "canonicalize.urdna2015" }, { entailment: "OWL" }, { entailment: "RDFS" },
      { requireTermSemantics: true }, { requireNormativeBody: true }, { contextLoading: "REMOTE" }, { ...before.active.find(s => s.coverageId === id)! },
      { declaredResources: { inputBytes: 4194305, outputBytes: 0, items: 0, durationMs: 1 } }]) {
      assert.equal(evaluateStandardProfile(registry, { ...r, ...extra }).status, "HOLD")
    }
  }
})

test("CP11 declared N-Quads route is explicitly invoked and keeps all three digest roles separate", async () => {
  const r = request(ids[0]!, "canonicalize.nquads")
  assert.equal(evaluateStandardProfile(registry, r).status, "DECLARATION_MATCH")
  const engine = createRdfCanonicalizer(), a = await engine.canonicalize({ format: "application/n-quads", text: '_:a <urn:p> _:b .' }),
    b = await engine.canonicalize({ format: "application/n-quads", text: '_:x <urn:p> _:y .' })
  assert.equal(a.status, "OK"); assert.equal(b.status, "OK")
  if (a.status !== "OK" || b.status !== "OK") throw new Error("digest expected")
  assert.notEqual(a.rawByteDigest.digest, b.rawByteDigest.digest); assert.notEqual(a.contractDigest.digest, b.contractDigest.digest)
  assert.deepEqual(a.datasetDigest, b.datasetDigest)
  assert.equal(a.contractDigest.digest, contractDigest(a.contractDigest.contract))
  assert.equal(a.receipt.profile.authority, "NOT_GRANTED")
})

test("CP11 pinned contexts are limited to the JSON-LD route and still require an independently matching runtime pin", async () => {
  assert.equal(evaluateStandardProfile(registry, request(ids[0]!, "canonicalize.jsonld", { contextLoading: "PINNED" })).status, "DECLARATION_MATCH")
  for (const operation of ["canonicalize.nquads", "canonicalize.dataset"]) {
    assert(evaluateStandardProfile(registry, request(ids[0]!, operation, { contextLoading: "PINNED" })).reasons.includes("PINNED_CONTEXT_OPERATION_NOT_DECLARED"))
  }
  const document = '{"@context":{"p":"urn:p"}}', policy = pinInterchangeContexts([{ url: "https://example.test/context", document, byteDigest: interchangeByteDigest(document) }])
  const input = { format: "application/ld+json", text: '{"@context":"https://example.test/context","@id":"urn:s","p":"value"}', blankNodeScope: "urn:registry:rdfc", policy, expectedPolicyDigest: policy.digest }
  const engine = createRdfCanonicalizer(), value = await engine.canonicalize(input)
  assert.equal(value.status, "OK"); if (value.status === "OK") assert.equal(value.value.canonicalNQuads, '<urn:s> <urn:p> "value" .\n')
  const wrong = await engine.canonicalize({ ...input, expectedPolicyDigest: "sha256:" + "0".repeat(64) })
  assert.equal(wrong.status, "REJECTED"); if (wrong.status === "REJECTED") assert.equal(wrong.issues[0]!.code, "CONTEXT_POLICY_CHANGED")
})

test("CP11 migration can be replayed but not overwritten, and the original 74-item baseline stays intact", async () => {
  const args = ["--import", "tsx", "scripts/record-rdf-canonical-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...args, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 5); assert.equal(checked.toRevision, 6); assert.deepEqual(checked.changed, ids)
  assert.equal(checked.actualExecution, "NOT_PERFORMED")
  const saved = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...args, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), saved); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})
