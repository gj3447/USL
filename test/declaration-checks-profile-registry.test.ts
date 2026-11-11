import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/declaration-checks-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const blob = (path: string) => execFileSync("git", ["show", `${migration.sourceCommit}:${path}`], { maxBuffer: 8 * 1024 * 1024 })
const before = parseStandardProfileRegistry(JSON.parse(blob(registryPath).toString("utf8")))
const current = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }

const changed = ["assessment:jsonld-export", "assessment:prov", "assessment:practice"]

test("CP20 declaration checks preserve all 104 prior definitions and replace check:* names with an executed test file", () => {
  assert.equal(before.profiles.length, 104); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const added = changed.map(id => current(id)), inputs = [...before.inputs]
  for (const pin of added[0]!.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, ...added], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  const hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  for (const p of added) {
    const prior = before.profiles.find(q => q.id === p.id && q.version === p.version - 1)!
    assert.equal(p.version, 2); assert.equal(p.disposition, prior.disposition); assert.deepEqual(p.support, prior.support)
    assert.deepEqual(p.suite.definitions, ["test/standard-declaration-checks.test.ts"]); assert.equal(p.suite.scope, "REPOSITORY_FIXTURE_ONLY")
    assert.match(prior.suite.definitions[0]!, /^check:/); assert.equal(p.suite.conformance, "NOT_ESTABLISHED_BY_REGISTRY")
    assert.equal(p.engine.sourceCommit, migration.sourceCommit); assert.equal(p.fullRequirementCompletion, "NOT_ESTABLISHED")
    for (const pin of [...p.engine.codePins, ...p.lossReport.evidencePins]) assert.equal(hash(blob(pin.path)), pin.digest, pin.path)
  }
  const { digest: _, ...body } = added[0]!
  assert.throws(() => createStandardProfile({ ...body, engine: { ...body.engine, codePins: [] } }))
  assert.equal(evaluateStandardProfile(registry, { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...registry.active.find(s => s.coverageId === changed[0])!,
    ...added[0]!.support.routes[0]!, entailment: "OWL_DL", declaredResources: { inputBytes: 1, outputBytes: 1, items: 1, durationMs: 1 } }).status, "HOLD")
})

test("CP20 declaration-checks migration replays exactly, refuses overwrite and preserves the original 74-item baseline", async () => {
  const args = ["--import", "tsx", "scripts/record-declaration-checks-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...args, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 9); assert.equal(checked.toRevision, 10); assert.deepEqual(checked.changed, changed)
  const saved = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...args, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), saved); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})
