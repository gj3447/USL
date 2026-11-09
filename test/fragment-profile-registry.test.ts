import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { contractDigest } from "../src/contract-core.js"
import { fragmentByteDigest } from "../src/addons/fragment-bindings.js"
import { evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL("../research/standard-profiles/registry.json", import.meta.url), "utf8")))
const migration = JSON.parse(await readFile(new URL("../research/standard-profiles/fragment-migration.json", import.meta.url), "utf8"))
const before = parseStandardProfileRegistry(JSON.parse(execFileSync("git", ["show", `${migration.sourceCommit}:research/standard-profiles/registry.json`], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })))
const ids = ["assessment:annotation", "technology:S37"]

test("CP08 registry: version 2 preserves original 74 definitions and has an exact, source-pinned migration", () => {
  assert.equal(before.profiles.length, 74); assert.equal(registry.active.length, 74)
  for (const old of before.profiles) assert.deepEqual(registry.profiles.find(p => p.id === old.id && p.version === old.version), old)
  const additions = ids.map(id => registry.profiles.find(p => p.coverageId === id && p.version === 2)!)
  assert.ok(additions.every(p => p && p.disposition === "IMPLEMENTED_BOUNDED" && p.fullRequirementCompletion === "NOT_ESTABLISHED"))
  const inputs = [...before.inputs]
  for (const p of additions[0]!.lossReport.evidencePins) if (!inputs.some(q => q.path === p.path && q.digest === p.digest)) inputs.push(p)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, ...additions], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  for (const profile of additions) {
    assert.equal(profile.engine.sourceCommit, migration.sourceCommit)
    for (const pin of [...profile.engine.codePins, ...profile.lossReport.evidencePins]) {
      const raw = execFileSync("git", ["show", `${migration.sourceCommit}:${pin.path}`], { maxBuffer: 4 * 1024 * 1024 })
      assert.equal(fragmentByteDigest(raw), pin.digest, pin.path)
    }
  }
})

test("CP08 registry: scoped text operations match declarations while general annotation/HTML/entailment stays unsupported", () => {
  for (const id of ids) {
    const selected = registry.active.find(s => s.coverageId === id)!, p = registry.profiles.find(p => p.id === selected.profileId && p.version === selected.version)!
    const route = p.support.routes.find(r => r.operation === "createFragmentResolver.search")!
    const request = { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected, ...route,
      terms: ["http://www.w3.org/ns/oa#TextQuoteSelector"], requireTermSemantics: true, declaredResources: { inputBytes: 1024, outputBytes: 1024, items: 1, durationMs: 100 } }
    const result = evaluateStandardProfile(registry, request)
    assert.equal(result.status, "DECLARATION_MATCH"); assert.equal(result.actualExecution, "NOT_PERFORMED"); assert.equal(result.authority, "NOT_GRANTED")
    for (const change of [{ inputSyntax: "text/html" }, { operation: "resolveXPath" }, { terms: ["http://www.w3.org/ns/oa#SvgSelector"] }, { entailment: "OWL" }, { contextLoading: "REMOTE" }]) {
      assert.equal(evaluateStandardProfile(registry, { ...request, ...change }).status, "HOLD")
    }
    const old = before.active.find(s => s.coverageId === id)!
    assert.equal(evaluateStandardProfile(registry, { ...request, ...old }).status, "HOLD", "old definitions are preserved, never silently redirected")
  }
})

test("CP08 registry: recorded transition and original baseline both pass their independent readers", () => {
  const checked = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/record-fragment-profile.ts", "--check"], { encoding: "utf8", timeout: 30_000 }))
  assert.equal(checked.mode, "HISTORICAL_DECLARATION_MIGRATION_CHECKED"); assert.deepEqual(checked.changed, ids)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30_000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})

test("CP08 registry: deadline fix is a new version and preserves the exact v2 definition", async () => {
  const fix = JSON.parse(await readFile(new URL("../research/standard-profiles/fragment-deadline-migration.json", import.meta.url), "utf8"))
  const previous = parseStandardProfileRegistry(JSON.parse(execFileSync("git", ["show", `${fix.sourceCommit}:research/standard-profiles/registry.json`], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })))
  for (const p of previous.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  for (const id of ids) {
    const selected = registry.active.find(s => s.coverageId === id)!
    assert.ok(selected.version >= 3)
    const current = registry.profiles.find(p => p.id === selected.profileId && p.version === 3)!
    assert.equal(current.engine.sourceCommit, fix.sourceCommit)
    assert.notEqual(current.digest, registry.profiles.find(p => p.id === current.id && p.version === 2)!.digest)
  }
  const checked = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/record-fragment-profile.ts", "--check", "--migration", "research/standard-profiles/fragment-deadline-migration.json"], { encoding: "utf8", timeout: 30_000 }))
  assert.equal(checked.fromRevision, 2); assert.equal(checked.toRevision, 3); assert.equal(checked.actualExecution, "NOT_PERFORMED")
})
