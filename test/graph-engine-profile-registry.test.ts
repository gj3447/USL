import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/graph-engine-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const blob = (path: string) => execFileSync("git", ["show", `${migration.sourceCommit}:${path}`], { maxBuffer: 8 * 1024 * 1024 })
const before = parseStandardProfileRegistry(JSON.parse(blob(registryPath).toString("utf8")))
const ids = ["assessment:rdfs", "assessment:owl", "assessment:shacl", "assessment:sparql-query", "assessment:sparql-update", "assessment:sparql-results", "technology:S10"]
const current = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }
const request = (id: string, extra: Record<string, unknown> = {}) => {
  const selected = registry.active.find(s => s.coverageId === id)!, profile = current(id)
  return { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected, ...profile.support.routes[0]!, entailment: profile.support.entailments[0]!,
    declaredResources: { inputBytes: 1024, outputBytes: 2048, items: 2, durationMs: 1000 }, ...extra }
}

test("CP18 preserves all 92 prior definitions and pins the owner backend, runtime assets and evidence", () => {
  assert.equal(before.profiles.length, 92); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const added = ids.map(id => registry.profiles.find(p => p.coverageId === id && p.version === 2)!), inputs = [...before.inputs]
  for (const pin of added[0]!.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, ...added], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  const first = added[0]!, hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  for (const p of added) {
    assert.equal(p.engine.sourceCommit, migration.sourceCommit); assert.equal(p.engine.kind, "REGISTERED_OWNER_ENGINE")
    assert.match(p.engine.versionPin!, /rdflib=7\.6\.0;pyshacl=0\.40\.1;owlrl=7\.6\.2/)
    assert.equal(p.fullRequirementCompletion, "NOT_ESTABLISHED"); assert.equal(p.suite.executionForRegistryVersion, "NOT_RUN")
    assert.equal(p.suite.conformance, "NOT_ESTABLISHED_BY_REGISTRY")
    assert.deepEqual(p.engine.codePins, first.engine.codePins); assert.deepEqual(p.lossReport.evidencePins, first.lossReport.evidencePins)
  }
  for (const pin of [...first.engine.codePins, ...first.lossReport.evidencePins]) assert.equal(hash(blob(pin.path)), pin.digest, pin.path)
  for (const name of ["graph-engine-rdflib.py", "bounded-read.ts", "cli-process.ts", "process-locks.ts", "requirements-standards.txt", "copy-runtime-assets.mjs", "package-lock.json"]) assert(first.engine.codePins.some(p => p.path.endsWith(name)), name)
})

test("CP18 runtime declarations require separate delegation and never grant query/update, protocol or full-language authority", () => {
  for (const id of ids) {
    const r = request(id), match = evaluateStandardProfile(registry, r)
    assert.equal(match.status, "DELEGATION_REQUIRED", JSON.stringify(match)); assert.equal(match.actualExecution, "NOT_PERFORMED")
    assert.equal(match.authority, "NOT_GRANTED"); assert.equal(match.semanticTruth, "NOT_EVALUATED")
    for (const extra of [{ operation: "GQL_QUERY" }, { entailment: "OWL_DL" }, { requireNormativeBody: true }, { contextLoading: "REMOTE" }, { contextLoading: "PINNED" },
      { ...before.active.find(s => s.coverageId === id)! }, { outputSyntax: "application/sparql-results+json" },
      { declaredResources: { inputBytes: 4194305, outputBytes: 0, items: 0, durationMs: 1 } }]) assert.equal(evaluateStandardProfile(registry, { ...r, ...extra }).status, "HOLD")
  }
  assert.equal(evaluateStandardProfile(registry, request("assessment:sparql-query", { operation: "UPDATE" })).status, "HOLD")
  assert.equal(current("assessment:gql").disposition, "UNSUPPORTED")
  assert.match(current("assessment:sparql-results").limitation, /does not implement standard SPARQL Results/)
})

test("runtime delegation cannot be resealed as native implementation or fixture-only delegation", () => {
  const p = current("assessment:shacl"), { digest: _, ...body } = p
  assert.throws(() => createStandardProfile({ ...body, engine: { ...body.engine, kind: "USL_NATIVE" } }), /registered owner engine/)
  assert.throws(() => createStandardProfile({ ...body, engine: { ...body.engine, codePins: [] } }), /registered owner engine/)
  assert.throws(() => createStandardProfile({ ...body, disposition: "IMPLEMENTED_BOUNDED" }), /bounded implementation/)
  assert.throws(() => createStandardProfile({ ...body, disposition: "DELEGATED_TEST_TOOLING" }), /repository test tooling/)
})

test("CP18 migration replays exactly, refuses overwrite and preserves the original 74-item baseline", async () => {
  const args = ["--import", "tsx", "scripts/record-graph-engine-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...args, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 6); assert.equal(checked.toRevision, 7); assert.deepEqual(checked.changed, ids)
  assert.equal(checked.actualExecution, "NOT_PERFORMED")
  const saved = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...args, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), saved); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})
