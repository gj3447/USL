import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"
import { createStandardInterchange, interchangeByteDigest, pinInterchangeContexts } from "../src/addons/standard-interchange.js"

const root = new URL("../", import.meta.url), registryPath = "research/standard-profiles/registry.json", migrationPath = "research/standard-profiles/interchange-migration.json"
const registry = parseStandardProfileRegistry(JSON.parse(await readFile(new URL(registryPath, root), "utf8")))
const migration = JSON.parse(await readFile(new URL(migrationPath, root), "utf8"))
const before = parseStandardProfileRegistry(JSON.parse(execFileSync("git", ["show", `${migration.sourceCommit}:${registryPath}`], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })))
const ids = ["assessment:rdf-model", "assessment:rdf-syntax", "assessment:jsonld-processing", "assessment:lpg", "assessment:nary", "technology:S09"]
const active = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }
const request = (id: string, operation: string, extra: Record<string, unknown> = {}) => {
  const selected = registry.active.find(s => s.coverageId === id)!, p = active(id), route = p.support.routes.find(r => r.operation === operation)!
  return { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected, ...route,
    declaredResources: { inputBytes: 1024, outputBytes: 1024, items: 1, durationMs: 1000 }, ...extra }
}

test("CP10 registry preserves all prior definitions and pins processor, subprocess and official corpus sources", () => {
  assert.equal(before.profiles.length, 78); assert.equal(registry.active.length, 74)
  for (const p of before.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  const additions = ids.map(id => registry.profiles.find(p => p.coverageId === id && p.version === 2)!)
  const inputs = [...before.inputs]
  for (const pin of additions[0]!.lossReport.evidencePins) if (!inputs.some(p => p.path === pin.path && p.digest === pin.digest)) inputs.push(pin)
  const after = { ...before, revision: before.revision + 1, profiles: [...before.profiles, ...additions], inputs,
    active: before.active.map(s => migration.plans.find((p: { coverageId: string }) => p.coverageId === s.coverageId)?.to ?? s) }
  assert.equal(contractDigest(after), migration.after.digest)
  assert.deepEqual(validateStandardRegistryTransition(before, after, migration.plans), migration.reviewed)
  for (const p of additions) {
    assert.equal(p.engine.sourceCommit, migration.sourceCommit); assert.equal(p.fullRequirementCompletion, "NOT_ESTABLISHED")
    assert.equal(p.suite.executionForRegistryVersion, "NOT_RUN"); assert.equal(p.suite.conformance, "NOT_ESTABLISHED_BY_REGISTRY")
  }
  const p = additions[0]!
  for (const name of ["standard-interchange-process.ts", "standard-interchange-worker.ts", "standard-interchange-lpg.ts", "standard-interchange-model.ts", "cli-process.ts", "package-lock.json"]) {
    assert(p.engine.codePins.some(pin => pin.path.endsWith(name)), name)
  }
  assert.equal(p.lossReport.evidencePins.filter(pin => pin.path.includes("/fixtures/")).length, 22)
  for (const pin of [...p.engine.codePins, ...p.lossReport.evidencePins]) {
    const bytes = execFileSync("git", ["show", `${migration.sourceCommit}:${pin.path}`], { maxBuffer: 4 * 1024 * 1024 })
    assert.equal("sha256:" + createHash("sha256").update(bytes).digest("hex"), pin.digest)
  }
  // Later revisions may re-version the wrapper (e.g. CP20 suite evidence), but CP10 must not absorb it.
  const wrapper = active("assessment:jsonld-export")
  assert.deepEqual(wrapper.support.routes, before.profiles.find(p => p.coverageId === "assessment:jsonld-export" && p.version === 1)!.support.routes, "declaration wrapper remains a separate historical capability")
  assert.ok(!migration.plans.some((plan: { coverageId: string }) => plan.coverageId === "assessment:jsonld-export"))
  assert.equal(registry.overallVerdict, "NOT_A_STANDARDS_SUPERSET")
})

test("CP10 declared routes match selected domain operations while old versions and unsupported operations HOLD", () => {
  for (const id of ids) {
    const p = active(id), operation = p.support.routes[0]!.operation, r = request(id, operation)
    const result = evaluateStandardProfile(registry, r)
    assert.equal(result.status, "DECLARATION_MATCH"); assert.equal(result.authority, "NOT_GRANTED"); assert.equal(result.actualExecution, "NOT_PERFORMED")
    for (const extra of [{ inputSyntax: "RDF/XML" }, { operation: "jsonld.frame" }, { operation: "executeGQL" }, { entailment: "OWL" }, { contextLoading: "REMOTE" },
      { ...before.active.find(s => s.coverageId === id)! }]) assert.equal(evaluateStandardProfile(registry, { ...r, ...extra }).status, "HOLD")
  }
})

test("CP10 pinned contexts are operation-scoped declarations and the real processor still enforces independent policy pins", async () => {
  const id = "assessment:jsonld-processing", r = request(id, "jsonld.expand", { contextLoading: "PINNED" })
  assert.equal(evaluateStandardProfile(registry, r).status, "DECLARATION_MATCH")
  assert(evaluateStandardProfile(registry, request(id, "jsonld.from-rdf", { contextLoading: "PINNED" })).reasons.includes("PINNED_CONTEXT_OPERATION_NOT_DECLARED"))
  assert(evaluateStandardProfile(registry, request("assessment:rdf-model", "read-rdf", { contextLoading: "PINNED" })).reasons.includes("PINNED_CONTEXT_OPERATION_NOT_DECLARED"))
  const doc = '{"@context":{"p":"urn:p"}}', policy = pinInterchangeContexts([{ url: "https://example.test/context", document: doc, byteDigest: interchangeByteDigest(doc) }])
  const engine = createStandardInterchange(), input = { operation: "jsonld", action: "expand", text: '{"@context":"https://example.test/context","@id":"urn:s","p":"value"}',
    blankNodeScope: "urn:registry:test", policy, expectedPolicyDigest: policy.digest }
  const result = await engine.run(input); assert.equal(result.status, "OK", JSON.stringify(result))
  if (result.status === "OK" && result.value.kind === "jsonld") assert.deepEqual(result.value.document, [{ "@id": "urn:s", "urn:p": [{ "@value": "value" }] }])
  const changed = await engine.run({ ...input, expectedPolicyDigest: "sha256:" + "0".repeat(64) })
  assert.equal(changed.status, "REJECTED"); if (changed.status === "REJECTED") assert.equal(changed.issues[0]!.code, "CONTEXT_POLICY_CHANGED")
})

test("CP10 context declarations cannot enable imports without an explicit mode and supported operation list", () => {
  const p = active("assessment:jsonld-processing"), { digest: _, ...body } = p
  for (const context of [
    { ...body.support.context, operations: undefined },
    { ...body.support.context, operations: ["executeGQL"] },
    { ...body.support.context, operations: ["jsonld.expand", "jsonld.expand"] },
    { ...body.support.context, mode: "NO_CONTEXT_PROCESSOR" },
    { ...body.support.context, imports: "NO_AUTO_IMPORTS" },
  ]) {
    // Omitted optional fields are tested as wire data, not an undefined JS value.
    assert.throws(() => createStandardProfile(JSON.parse(JSON.stringify({ ...body, support: { ...body.support, context } }))), /context|duplicate/)
  }
})

test("CP10 recorded migration is independently replayed and cannot overwrite prior records", async () => {
  const command = ["--import", "tsx", "scripts/record-interchange-profile.ts"]
  const checked = JSON.parse(execFileSync(process.execPath, [...command, "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.mode, "HISTORICAL_DECLARATION_MIGRATION_CHECKED"); assert.deepEqual(checked.changed, ids)
  assert.equal(checked.fromRevision, 3); assert.equal(checked.toRevision, 4); assert.equal(checked.actualExecution, "NOT_PERFORMED")
  const old = await readFile(new URL(migrationPath, root)), registryBytes = await readFile(new URL(registryPath, root))
  assert.throws(() => execFileSync(process.execPath, [...command, "--source-commit", migration.sourceCommit], { stdio: "pipe", timeout: 30000 }), /existing migration records are immutable/)
  assert.deepEqual(await readFile(new URL(migrationPath, root)), old); assert.deepEqual(await readFile(new URL(registryPath, root)), registryBytes)
  const baseline = JSON.parse(execFileSync("python3", ["-B", "scripts/build-standard-profiles.py", "--check"], { encoding: "utf8", timeout: 30000 }))
  assert.equal(baseline.mode, "BASELINE_PRESERVED"); assert.equal(baseline.profiles, 74)
})

test("CP10 Unicode/context-byte fixes append v3 without rewriting the v2 processor or evidence", async () => {
  const path = "research/standard-profiles/interchange-unicode-migration.json"
  const fix = JSON.parse(await readFile(new URL(path, root), "utf8"))
  const previous = parseStandardProfileRegistry(JSON.parse(execFileSync("git", ["show", `${fix.sourceCommit}:${registryPath}`], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })))
  assert.equal(previous.revision, 4)
  for (const p of previous.profiles) assert.deepEqual(registry.profiles.find(q => q.id === p.id && q.version === p.version), p)
  for (const id of ids) {
    const p = registry.profiles.find(p => p.coverageId === id && p.version === 3)!
    assert.equal(p.engine.sourceCommit, fix.sourceCommit)
    assert.notEqual(p.digest, registry.profiles.find(q => q.id === p.id && q.version === 2)!.digest)
    assert.equal(p.fullRequirementCompletion, "NOT_ESTABLISHED")
  }
  const checked = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/record-interchange-profile.ts", "--check", "--migration", path], { encoding: "utf8", timeout: 30000 }))
  assert.equal(checked.fromRevision, 4); assert.equal(checked.toRevision, 5); assert.deepEqual(checked.changed, ids)
})
