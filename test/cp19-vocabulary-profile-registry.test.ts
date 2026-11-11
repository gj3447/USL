import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/cp19-vocabulary-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const blob = (path: string) => execFileSync("git", ["show", `${migration.sourceCommit}:${path}`], { maxBuffer: 8 * 1024 * 1024 })
const before = parseStandardProfileRegistry(JSON.parse(blob(registryPath).toString("utf8")))
const current = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }

const changed = ["assessment:catalog", "assessment:tabular", "assessment:ldp", "technology:S13"]

test("CP19 vocabulary records preserve all 100 prior definitions and pin the catalog validator source", () => {
  assert.equal(before.profiles.length, 100); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const added = migration.plans.map((plan: { to: { profileId: string; version: number } }) => registry.profiles.find(p => p.id === plan.to.profileId && p.version === plan.to.version)!), inputs = [...before.inputs]
  assert.deepEqual(migration.plans.map((p: { coverageId: string }) => p.coverageId).sort(), [...changed].sort())
  // The version this migration recorded; later revisions may supersede it (catalog-correction v3).
  const catalog = added.find((p: { coverageId: string }) => p.coverageId === "assessment:catalog")!
  for (const pin of catalog.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, ...added], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  assert.equal(catalog.disposition, "IMPLEMENTED_BOUNDED"); assert.equal(catalog.engine.kind, "USL_NATIVE"); assert.equal(catalog.engine.sourceCommit, migration.sourceCommit)
  assert.equal(catalog.fullRequirementCompletion, "NOT_ESTABLISHED"); assert.equal(catalog.suite.conformance, "NOT_ESTABLISHED_BY_REGISTRY")
  const hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  for (const pin of [...catalog.engine.codePins, ...catalog.lossReport.evidencePins]) assert.equal(hash(blob(pin.path)), pin.digest, pin.path)
})

test("tabular, RML and LDP stay unsupported with a recorded reason; no unbacked delegation is declared", () => {
  for (const [id, disposition] of [["assessment:tabular", "UNSUPPORTED"], ["assessment:ldp", "UNSUPPORTED"], ["technology:S13", "RESEARCH_REQUIRED"]] as const) {
    const p = current(id)
    assert.equal(p.version, 2); assert.equal(p.disposition, disposition); assert.equal(p.engine.kind, "NONE"); assert.deepEqual(p.support.operations, [])
    assert.match(p.scope, /Decision 2026-11-11/); assert.equal(p.fullRequirementCompletion, "NOT_ESTABLISHED")
    const { digest: _, ...body } = p
    assert.throws(() => createStandardProfile({ ...body, disposition: "DELEGATED_OWNER_RUNTIME" }))
    assert.throws(() => createStandardProfile({ ...body, disposition: "IMPLEMENTED_BOUNDED" }))
  }
})

test("the catalog declaration matches only its two bounded operations and grants nothing", () => {
  const selected = registry.active.find(s => s.coverageId === "assessment:catalog")!, profile = current("assessment:catalog")
  for (const [i, route] of profile.support.routes.entries()) {
    const r = { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected, ...route, entailment: profile.support.entailments[i]!,
      declaredResources: { inputBytes: 1024, outputBytes: 1024, items: 2, durationMs: 1000 } }
    const match = evaluateStandardProfile(registry, r)
    assert.notEqual(match.status, "HOLD", JSON.stringify(match)); assert.equal(match.actualExecution, "NOT_PERFORMED"); assert.equal(match.authority, "NOT_GRANTED")
    for (const extra of [{ operation: "dcat.harvest" }, { entailment: "OWL_DL" }, { requireNormativeBody: true }, { contextLoading: "REMOTE" }, { outputSyntax: "text/turtle" },
      { ...before.active.find(s => s.coverageId === "assessment:catalog")! }]) assert.equal(evaluateStandardProfile(registry, { ...r, ...extra }).status, "HOLD", JSON.stringify(extra))
  }
})

test("CP19 vocabulary migration replays exactly, refuses overwrite and preserves the original 74-item baseline", async () => {
  const args = ["--import", "tsx", "scripts/record-cp19-vocabulary-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...args, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 8); assert.equal(checked.toRevision, 9); assert.deepEqual([...checked.changed].sort(), [...changed].sort())
  const saved = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...args, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), saved); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})
