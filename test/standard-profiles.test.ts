import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createStandardProfile, evaluateStandardProfile, parseStandardProfileRegistry, STANDARD_BASELINE_IDS, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"

const raw = JSON.parse(await readFile(new URL("../research/standard-profiles/registry.json", import.meta.url), "utf8"))
const coverage = JSON.parse(await readFile(new URL("../research/standards-coverage/coverage.json", import.meta.url), "utf8"))
const registry = parseStandardProfileRegistry(raw)
const profile = (id: string) => registry.profiles.find(p => p.coverageId === id)!
// The currently selected version; `profile` above is the original CP09 definition.
const active = (id: string) => { const s = registry.active.find(s => s.coverageId === id)!; return registry.profiles.find(p => p.id === s.profileId && p.version === s.version)! }
const request = (id: string, extra: Record<string, unknown> = {}) => {
  const selected = registry.active.find(s => s.coverageId === id)!, route = profile(id).support.routes[0]
  return { schema: "usl-standard-profile-request/v1", registryDigest: contractDigest(registry), ...selected,
    operation: route?.operation ?? "query", inputSyntax: route?.inputSyntax ?? "unknown-input", outputSyntax: route?.outputSyntax ?? "unknown-output",
    declaredResources: { inputBytes: 100, outputBytes: 100, items: 1, durationMs: 100 }, ...extra }
}
const clone = () => structuredClone(raw)
function nextVersion() {
  const next = clone(), current = profile("control:C01"), { digest: _, ...body } = current
  const replacement = createStandardProfile({ ...body, version: 2, title: body.title + " — explicitly reviewed revision" })
  next.revision++
  next.profiles.push(replacement)
  const to = { coverageId: replacement.coverageId, profileId: replacement.id, version: replacement.version, profileDigest: replacement.digest }
  next.active[next.active.findIndex((s: any) => s.coverageId === replacement.coverageId)] = to
  const plan = { schema: "usl-standard-profile-migration/v1", coverageId: replacement.coverageId,
    from: registry.active.find(s => s.coverageId === replacement.coverageId), to, sourcePreservation: "REQUIRED", targetLossReportDigest: contractDigest(replacement.lossReport) }
  return { next, plan, replacement }
}

test("CP09: all 22 assessments, 40 technologies and 12 controls retain exact historical IDs and source records", () => {
  const original = [...coverage.assessments, ...coverage.inheritedTechnologies, ...coverage.inheritedControls]
  assert.equal(original.length, 74); assert.equal(registry.active.length, 74)
  assert.deepEqual(new Set(registry.active.map(s => s.coverageId)), new Set(original.map((p: any) => p.id)))
  assert.deepEqual(new Set(STANDARD_BASELINE_IDS), new Set(original.map((p: any) => p.id)))
  for (const row of original) assert.deepEqual(profile(row.id).origin.record, row)
  const technologies = registry.profiles.filter(p => p.kind === "TECHNOLOGY" && p.version === 1)
  assert.equal(technologies.filter(p => p.disposition === "IMPLEMENTED_BOUNDED").length, 4)
  assert.ok(technologies.every(p => p.origin.record.upstreamExecution === "NOT_TESTED"))
  assert.equal(registry.overallVerdict, "NOT_A_STANDARDS_SUPERSET")
})

test("CP09: a local control declaration match neither executes nor grants authority", () => {
  const result = evaluateStandardProfile(registry, request("control:C01"))
  assert.equal(result.status, "DECLARATION_MATCH", JSON.stringify(result))
  assert.equal(result.actualExecution, "NOT_PERFORMED"); assert.equal(result.actualResources, "NOT_MEASURED")
  assert.equal(result.authority, "NOT_GRANTED"); assert.equal(result.semanticTruth, "NOT_EVALUATED")
})

test("CP09: declaration export is not a lossless general JSON-LD importer", () => {
  const p = active("assessment:jsonld-export"), ack = { requireLossless: false, acknowledgedLossDigest: contractDigest(p.lossReport) }
  assert.ok(evaluateStandardProfile(registry, request(p.coverageId)).reasons.includes("LOSSLESS_NOT_ESTABLISHED"))
  assert.ok(evaluateStandardProfile(registry, request(p.coverageId, { requireLossless: false })).reasons.includes("LOSS_REPORT_NOT_ACKNOWLEDGED"))
  assert.equal(evaluateStandardProfile(registry, request(p.coverageId, ack)).status, "DECLARATION_MATCH")
  const route = p.support.routes[0]!
  const reversed = evaluateStandardProfile(registry, request(p.coverageId, { ...ack, inputSyntax: route.outputSyntax, outputSyntax: route.inputSyntax }))
  assert.ok(reversed.reasons.includes("OPERATION_SYNTAX_DIRECTION_NOT_SUPPORTED"))
})

test("CP09: independent registry/profile pins and exact versions prevent silent fallback", () => {
  for (const extra of [{ registryDigest: `sha256:${"0".repeat(64)}` }, { profileDigest: `sha256:${"1".repeat(64)}` }, { version: 999 }]) {
    assert.equal(evaluateStandardProfile(registry, request("control:C01", extra)).status, "HOLD")
  }
})

test("CP09: fixture SHACL delegation is not a runtime standard engine", () => {
  // Keep testing the preserved v1 fixture-only contract after later runtime profiles.
  const old = profile("assessment:shacl"), historical = clone()
  const selected = { coverageId: old.coverageId, profileId: old.id, version: old.version, profileDigest: old.digest }
  historical.active[historical.active.findIndex((s: any) => s.coverageId === old.coverageId)] = selected
  const r = { ...request(old.coverageId), ...selected, registryDigest: contractDigest(historical) }
  const rejected = evaluateStandardProfile(historical, r)
  assert.ok(rejected.reasons.includes("TEST_TOOLING_IS_NOT_A_RUNTIME_ENGINE"))
  const declared = evaluateStandardProfile(historical, { ...r, executionContext: "REPOSITORY_FIXTURE" })
  assert.equal(declared.status, "DELEGATION_REQUIRED"); assert.equal(declared.actualExecution, "NOT_PERFORMED")
})

test("CP09: related local controls do not implement the upstream technology", () => {
  const p = profile("technology:S01")
  assert.ok(p.relatedControls.length > 0)
  const r = request("control:C01")
  const result = evaluateStandardProfile(registry, request(p.coverageId, { operation: r.operation, inputSyntax: r.inputSyntax, outputSyntax: r.outputSyntax }))
  assert.equal(result.status, "HOLD")
  assert.ok(result.reasons.includes("RESEARCH_REQUIRED") || result.reasons.includes("UNSUPPORTED"))
})

test("CP09: term semantics, entailment, remote contexts and declared excess budgets remain separate gates", () => {
  for (const [extra, reason] of [
    [{ requireTermSemantics: true }, "TERM_SEMANTICS_NOT_IMPLEMENTED"], [{ entailment: "RDFS" }, "ENTAILMENT_NOT_SUPPORTED"],
    [{ terms: ["http://www.w3.org/2000/01/rdf-schema#Class"] }, "TERM_NOT_DECLARED"], [{ contextLoading: "REMOTE" }, "REMOTE_CONTEXT_NOT_ALLOWED"],
    [{ contextLoading: "PINNED" }, "PINNED_CONTEXT_OPERATION_NOT_DECLARED"],
    [{ declaredResources: { inputBytes: 1048577, outputBytes: 0, items: 1, durationMs: 1 } }, "DECLARED_RESOURCE_BUDGET_EXCEEDED"],
  ] as const) assert.ok(evaluateStandardProfile(registry, request("control:C01", extra)).reasons.includes(reason))
})

test("CP09: Recommendation, Note, Draft, candidate and ISO abstract access are not interchangeable", () => {
  assert.ok(profile("assessment:drafts").editions.some(e => e.publicationClass === "CANDIDATE"))
  assert.ok(profile("assessment:drafts").editions.some(e => e.publicationClass === "DRAFT"))
  assert.ok(profile("assessment:nary").editions.some(e => e.publicationClass === "NOTE"))
  assert.ok(profile("assessment:jsonld-export").editions.some(e => e.publicationClass === "RECOMMENDATION"))
  assert.ok(profile("assessment:gql").editions.every(e => e.normativeAccess === "ABSTRACT_ONLY" && e.normativeBodyDigest === null))
  const p = active("assessment:jsonld-export")
  const result = evaluateStandardProfile(registry, request(p.coverageId, { requireNormativeBody: true, requireLossless: false, acknowledgedLossDigest: contractDigest(p.lossReport) }))
  assert.ok(result.reasons.includes("NORMATIVE_BODY_NOT_AVAILABLE"))
  const bad = clone(), changed = bad.profiles.find((p: any) => p.coverageId === "assessment:drafts")
  changed.editions[0].publicationClass = "RECOMMENDATION"
  assert.throws(() => parseStandardProfileRegistry(bad), /publication class/u)
})

test("CP09: missing/duplicated original IDs, wrong roles and rewritten source records are rejected", () => {
  const missing = clone(); missing.active.pop(); assert.throws(() => parseStandardProfileRegistry(missing))
  const duplicate = clone(); duplicate.active[0] = duplicate.active[1]; assert.throws(() => parseStandardProfileRegistry(duplicate), /duplicate/u)
  const wrongRole = clone(); wrongRole.profiles[0].kind = "CONTROL"; assert.throws(() => parseStandardProfileRegistry(wrongRole), /role/u)
  const rewritten = clone(); rewritten.profiles[0].origin.record.scope = "FULL STANDARD SUPPORT"; assert.throws(() => parseStandardProfileRegistry(rewritten), /historical coverage/u)
  const elevated = clone(); elevated.overallVerdict = "STANDARDS_SUPERSET"; assert.throws(() => parseStandardProfileRegistry(elevated))
})

test("CP09: unknown-source losslessness or unsupported-engine claims cannot be manufactured by resealing", () => {
  const p = profile("assessment:gql"), { digest: _, ...body } = p
  assert.throws(() => createStandardProfile({ ...body, lossReport: { ...body.lossReport, mode: "LOSSLESS_WITHIN_PROFILE" } }), /losslessness/u)
  assert.throws(() => createStandardProfile({ ...body, disposition: "IMPLEMENTED_BOUNDED" }), /implementation/u)
  const source = structuredClone(body.editions[0]!)
  source.normativeBodyDigest = `sha256:${"0".repeat(64)}`
  assert.throws(() => createStandardProfile({ ...body, editions: [source] }), /normative body/u)
})

test("CP09: explicit append-only profile migration preserves old definitions without executing migration", () => {
  const { next, plan } = nextVersion(), result = validateStandardRegistryTransition(registry, next, [plan])
  assert.equal(result.status, "DECLARATION_TRANSITION_REVIEWED")
  assert.deepEqual(result.changed, ["control:C01"])
  assert.equal(result.actualMigration, "NOT_PERFORMED"); assert.equal(result.authority, "NOT_GRANTED")
})

test("CP09: missing plans, wrong loss pins and removed profile history cannot activate a new selection", () => {
  const { next, plan } = nextVersion()
  assert.throws(() => validateStandardRegistryTransition(registry, next, []), /migration plan/u)
  assert.throws(() => validateStandardRegistryTransition(registry, next, [{ ...plan, targetLossReportDigest: `sha256:${"0".repeat(64)}` }]), /loss report/u)
  const deleted = structuredClone(next); deleted.profiles = deleted.profiles.filter((p: any) => !(p.coverageId === "control:C01" && p.version === 1))
  assert.throws(() => validateStandardRegistryTransition(registry, deleted, [plan]), /history|removed/u)
  const overwritten = clone(), index = overwritten.profiles.findIndex((p: any) => p.coverageId === "control:C01")
  const { digest: _, ...body } = overwritten.profiles[index]
  const forged = createStandardProfile({ ...body, title: "rewritten v1" })
  overwritten.profiles[index] = forged; overwritten.revision++
  overwritten.active.find((s: any) => s.coverageId === "control:C01").profileDigest = forged.digest
  assert.throws(() => validateStandardRegistryTransition(registry, overwritten, []), /rewritten/u)
})
