import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/skos-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const blob = (path: string) => execFileSync("git", ["show", `${migration.sourceCommit}:${path}`], { maxBuffer: 8 * 1024 * 1024 })
const before = parseStandardProfileRegistry(JSON.parse(blob(registryPath).toString("utf8")))
const current = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }

test("CP19 SKOS declaration preserves all 99 prior definitions and pins the validator source and fixtures", () => {
  assert.equal(before.profiles.length, 99); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const added = registry.profiles.find(p => p.coverageId === "assessment:skos" && p.version === 2)!, inputs = [...before.inputs]
  for (const pin of added.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, added], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  assert.equal(added.engine.kind, "USL_NATIVE"); assert.equal(added.engine.sourceCommit, migration.sourceCommit)
  assert.equal(added.fullRequirementCompletion, "NOT_ESTABLISHED"); assert.equal(added.suite.executionForRegistryVersion, "NOT_RUN")
  assert.equal(added.suite.conformance, "NOT_ESTABLISHED_BY_REGISTRY")
  const hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  for (const pin of [...added.engine.codePins, ...added.lossReport.evidencePins]) assert.equal(hash(blob(pin.path)), pin.digest, pin.path)
  for (const name of ["standard-profile-adapters.ts", "standard-interchange-model.ts", "contract-core.ts"]) assert(added.engine.codePins.some(p => p.path.endsWith(name)), name)
})

test("the SKOS declaration matches only its two bounded operations and grants nothing", () => {
  const selected = registry.active.find(s => s.coverageId === "assessment:skos")!, profile = current("assessment:skos")
  const request = (route: number, entailment: string, extra: Record<string, unknown> = {}) => ({ schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected,
    ...profile.support.routes[route]!, entailment, declaredResources: { inputBytes: 1024, outputBytes: 1024, items: 2, durationMs: 1000 }, ...extra })
  for (const r of [request(0, "NONE"), request(1, "SKOS_S4_TO_S8_S19_TO_S26_S29_S31_S33_S39_TO_S45_ONLY")]) {
    const match = evaluateStandardProfile(registry, r)
    assert.notEqual(match.status, "HOLD", JSON.stringify(match)); assert.equal(match.actualExecution, "NOT_PERFORMED")
    assert.equal(match.authority, "NOT_GRANTED"); assert.equal(match.semanticTruth, "NOT_EVALUATED")
    for (const extra of [{ operation: "skos.infer" }, { entailment: "OWL_DL" }, { requireNormativeBody: true }, { contextLoading: "REMOTE" },
      { ...before.active.find(s => s.coverageId === "assessment:skos")! }, { outputSyntax: "text/turtle" },
      { declaredResources: { inputBytes: 4194305, outputBytes: 0, items: 0, durationMs: 1 } }]) assert.equal(evaluateStandardProfile(registry, { ...r, ...extra }).status, "HOLD", JSON.stringify(extra))
  }
  // The SSSOM / mapping-exchange catalog item is a different requirement and stays open.
  assert.equal(current("technology:S12").disposition, "RESEARCH_REQUIRED"); assert.equal(current("technology:S12").version, 1)
  const { digest: _, ...body } = profile
  assert.throws(() => createStandardProfile({ ...body, engine: { ...body.engine, codePins: [] } }))
})

test("CP19 SKOS migration replays exactly, refuses overwrite and preserves the original 74-item baseline", async () => {
  const args = ["--import", "tsx", "scripts/record-skos-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...args, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 7); assert.equal(checked.toRevision, 8); assert.deepEqual(checked.changed, ["assessment:skos"])
  assert.equal(checked.actualExecution, "NOT_PERFORMED")
  const saved = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...args, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), saved); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})
