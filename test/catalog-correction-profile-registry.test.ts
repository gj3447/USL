import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/catalog-correction-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const blob = (path: string) => execFileSync("git", ["show", `${migration.sourceCommit}:${path}`], { maxBuffer: 8 * 1024 * 1024 })
const before = parseStandardProfileRegistry(JSON.parse(blob(registryPath).toString("utf8")))
const current = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }

test("catalog correction v3 preserves all 107 prior definitions and states the DQV cardinalities", () => {
  assert.equal(before.profiles.length, 107); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const added = current("assessment:catalog"), prior = before.profiles.find(p => p.id === added.id && p.version === 2)!, inputs = [...before.inputs]
  for (const pin of added.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, added], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  assert.equal(added.version, 3); assert.equal(added.disposition, prior.disposition); assert.deepEqual(added.support, prior.support)
  assert.match(prior.limitation, /DQV, DCAT and VoID state no cardinality constraints/)
  assert.match(added.limitation, /computedOn = 1, value = 1/); assert.doesNotMatch(added.limitation, /DQV, DCAT and VoID state no cardinality/)
  const hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  for (const pin of [...added.engine.codePins, ...added.lossReport.evidencePins]) assert.equal(hash(blob(pin.path)), pin.digest, pin.path)
  const { digest: _, ...body } = added
  assert.throws(() => createStandardProfile({ ...body, engine: { ...body.engine, codePins: [] } }))
  assert.equal(evaluateStandardProfile(registry, { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...registry.active.find(s => s.coverageId === "assessment:catalog")!,
    ...added.support.routes[0]!, entailment: "OWL_DL", declaredResources: { inputBytes: 1, outputBytes: 1, items: 1, durationMs: 1 } }).status, "HOLD")
})

test("catalog correction migration replays exactly, refuses overwrite and preserves the original 74-item baseline", async () => {
  const args = ["--import", "tsx", "scripts/record-catalog-correction-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...args, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 10); assert.equal(checked.toRevision, 11); assert.deepEqual(checked.changed, ["assessment:catalog"])
  const saved = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...args, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), saved); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})
