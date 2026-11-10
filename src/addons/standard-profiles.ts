/** CP09: versioned support declarations, not a standards processor or an execution grant. */
import { z } from "zod"
import { contractDigest, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"

const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/u), text = z.string().min(1).max(8192)
const path = z.string().min(1).max(1024).refine(p => !/[\\:\u0000-\u001f]/u.test(p) && p.split("/").every(s => s && s !== "." && s !== ".."))
const revision = z.number().int().min(1).max(1_000_000), pin = z.strictObject({ path, digest: hash })
export const STANDARD_BASELINE_IDS = Object.freeze([
  ...["rdf-model", "rdf-syntax", "jsonld-export", "jsonld-processing", "rdfc", "rdfs", "owl", "shacl", "sparql-query", "sparql-update",
    "sparql-results", "lpg", "gql", "prov", "skos", "catalog", "tabular", "annotation", "ldp", "practice", "nary", "drafts"].map(id => `assessment:${id}`),
  ...Array.from({ length: 40 }, (_, i) => `technology:S${String(i + 1).padStart(2, "0")}`),
  ...Array.from({ length: 12 }, (_, i) => `control:C${String(i + 1).padStart(2, "0")}`),
])
const baseline = new Set(STANDARD_BASELINE_IDS)
const coverageId = z.string().refine(id => baseline.has(id), "unknown baseline coverage ID")
const record = z.record(z.string(), z.unknown())
const edition = z.strictObject({ sourceId: text, sourceRecord: record, sourceDigest: hash,
  publicationClass: z.enum(["RECOMMENDATION", "CANDIDATE", "DRAFT", "NOTE", "ISO_PUBLICATION", "LOCAL_CONTRACT", "UNKNOWN"]),
  normativeAccess: z.enum(["PUBLIC_SECTIONS", "ABSTRACT_ONLY", "STATUS_ONLY", "LOCAL_SOURCE", "FULL_NORMATIVE_BODY", "NOT_REVIEWED"]),
  normativeBodyDigest: hash.nullable(), freshness: z.literal("RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION") })
const lossSchema = z.strictObject({ mode: z.enum(["NO_TRANSFORM", "DECLARATION_ONLY", "LOSSY", "LOSSLESS_WITHIN_PROFILE", "UNKNOWN"]),
  preserved: z.array(text).max(64), lost: z.array(text).max(64), unproven: z.array(text).max(64), evidencePins: z.array(pin).max(64) })
const budgetSchema = z.strictObject({ maxInputBytes: z.number().int().min(1).max(512 * 1024 * 1024), maxOutputBytes: z.number().int().min(1).max(512 * 1024 * 1024),
  maxItems: z.number().int().min(1).max(1_000_000), maxDurationMs: z.number().int().min(1).max(300_000), basis: z.literal("REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT") })
const bodySchema = z.strictObject({ id: contractIri, version: revision, coverageId, kind: z.enum(["ASSESSMENT", "TECHNOLOGY", "CONTROL"]), title: text,
  origin: z.strictObject({ sourcePath: path, sourceDigest: hash, record: record, recordDigest: hash, status: z.literal("HISTORICAL_RECORD_PRESERVED") }),
  disposition: z.enum(["IMPLEMENTED_BOUNDED", "DELEGATED_TEST_TOOLING", "DELEGATED_OWNER_RUNTIME", "UNSUPPORTED", "RESEARCH_REQUIRED"]), scope: text, limitation: text,
  editions: z.array(edition).min(1).max(32), relatedControls: z.array(coverageId).max(12),
  support: z.strictObject({ terms: z.array(contractIri).max(256), termSemantics: z.enum(["VOCABULARY_OR_PRESERVATION_ONLY", "EXPLICIT_PROCESSOR_PROFILE", "NONE"]),
    syntaxes: z.array(text).max(64), operations: z.array(text).max(64), entailments: z.array(text).max(16),
    routes: z.array(z.strictObject({ operation: text, inputSyntax: text, outputSyntax: text })).max(256),
    context: z.strictObject({ mode: z.enum(["FIXED_DECLARATION_CONTEXT", "LOCAL_FIXTURE_ONLY", "NO_CONTEXT_PROCESSOR", "PINNED_CONTEXT_PROCESSOR"]),
      remoteLoading: z.literal("FORBIDDEN"), imports: z.enum(["NO_AUTO_IMPORTS", "PINNED_CONTEXT_ONLY"]),
      operations: z.array(text).min(1).max(64).optional() }) }),
  engine: z.strictObject({ kind: z.enum(["USL_NATIVE", "EXTERNAL_TEST_TOOLING", "REGISTERED_OWNER_ENGINE", "NONE"]), id: contractIri.nullable(), versionPin: text.nullable(),
    sourceCommit: z.string().regex(/^[a-f0-9]{40}$/u).nullable(), codePins: z.array(pin).max(64) }),
  suite: z.strictObject({ scope: z.enum(["LOCAL_CONTROL_DEFINITIONS", "REPOSITORY_FIXTURE_ONLY", "NO_IMPLEMENTED_SUITE"]), definitions: z.array(text).max(64),
    executionForRegistryVersion: z.literal("NOT_RUN"), conformance: z.literal("NOT_ESTABLISHED_BY_REGISTRY") }),
  lossReport: lossSchema, budgets: budgetSchema,
  migration: z.strictObject({ mode: z.literal("EXPLICIT_VERSIONED_PLAN_REQUIRED"), sourcePreservation: z.literal("REQUIRED"), unknownVersion: z.literal("HOLD") }),
  followup: z.strictObject({ owner: z.literal("USL_PROFILE_OWNER"), packageIds: z.array(z.string().regex(/^package:CP(?:0[1-9]|1[0-9]|2[0-3])$/u)).min(1).max(23), required: text }),
  fullRequirementCompletion: z.literal("NOT_ESTABLISHED") })
const profileSchema = bodySchema.extend({ digest: hash })
export type StandardProfile = Readonly<z.infer<typeof profileSchema>>
const selectionSchema = z.strictObject({ coverageId, profileId: contractIri, version: revision, profileDigest: hash })
const registrySchema = z.strictObject({ schema: z.literal("usl-standard-profile-registry/v1"), id: contractIri, revision,
  authority: z.literal("SECONDARY_AI"), overallVerdict: z.literal("NOT_A_STANDARDS_SUPERSET"), inputs: z.array(pin).min(1).max(128),
  implementationBaseline: z.string().regex(/^[a-f0-9]{40}$/u), profiles: z.array(z.unknown()).min(74).max(1024), active: z.array(selectionSchema).length(74),
  authorityEffect: z.literal("NOT_GRANTED"), executionEffect: z.literal("NOT_PERFORMED") })
export type StandardProfileRegistry = Omit<z.infer<typeof registrySchema>, "profiles"> & { readonly profiles: readonly StandardProfile[] }
const key = (id: string, version: number) => JSON.stringify([id, version])
const pinKey = (p: z.infer<typeof pin>) => JSON.stringify([p.path, p.digest])
function ensure(condition: unknown, reason: string): asserts condition { if (!condition) throw new Error(reason) }
function unique(values: readonly string[], reason: string) { ensure(new Set(values).size === values.length, `duplicate ${reason}`) }
export function standardPublicationClass(value: unknown): z.infer<typeof edition>["publicationClass"] {
  if (typeof value !== "string") return "UNKNOWN"
  if (value.startsWith("W3C_CANDIDATE_RECOMMENDATION")) return "CANDIDATE"
  if (value.startsWith("W3C_RECOMMENDATION")) return "RECOMMENDATION"
  if (value.includes("WORKING_DRAFT")) return "DRAFT"
  if (value.includes("_NOTE_")) return "NOTE"
  if (value.startsWith("ISO_")) return "ISO_PUBLICATION"
  return value === "LOCAL_CONTRACT" ? "LOCAL_CONTRACT" : "UNKNOWN"
}
export function standardNormativeAccess(value: unknown): z.infer<typeof edition>["normativeAccess"] {
  if (value === "PUBLIC_SPEC_SECTIONS") return "PUBLIC_SECTIONS"
  if (value === "PUBLIC_CATALOG_ABSTRACT_ONLY") return "ABSTRACT_ONLY"
  if (value === "PUBLIC_STATUS_HISTORY") return "STATUS_ONLY"
  if (value === "LOCAL_SOURCE") return "LOCAL_SOURCE"
  if (value === "FULL_NORMATIVE_TEXT") return "FULL_NORMATIVE_BODY"
  return "NOT_REVIEWED"
}
function checkBody(p: z.infer<typeof bodySchema>) {
  ensure(p.origin.record.id === p.coverageId && contractDigest(p.origin.record) === p.origin.recordDigest, "historical coverage identity/digest mismatch")
  const expectedKind = p.coverageId.startsWith("assessment:") ? "ASSESSMENT" : p.coverageId.startsWith("technology:") ? "TECHNOLOGY" : "CONTROL"
  ensure(p.kind === expectedKind, "coverage role mismatch")
  for (const source of p.editions) {
    ensure(source.sourceRecord.id === source.sourceId && contractDigest(source.sourceRecord) === source.sourceDigest, "edition source identity/digest mismatch")
    ensure(source.publicationClass === standardPublicationClass(source.sourceRecord.publicationStatus), "publication class differs from recorded source")
    ensure(source.normativeAccess === standardNormativeAccess(source.sourceRecord.access), "normative access differs from recorded source")
    ensure(source.normativeBodyDigest === null || (source.normativeAccess === "FULL_NORMATIVE_BODY" && source.sourceRecord.bodyDigest === source.normativeBodyDigest), "normative body is not available in this evidence")
  }
  unique(p.editions.map(x => JSON.stringify([x.sourceId, x.sourceDigest])), "edition snapshot")
  for (const [label, values] of Object.entries({ terms: p.support.terms, syntaxes: p.support.syntaxes, operations: p.support.operations, entailments: p.support.entailments, controls: p.relatedControls })) unique(values, label)
  unique(p.support.routes.map(row => JSON.stringify([row.operation, row.inputSyntax, row.outputSyntax])), "operation syntax route")
  ensure(p.support.routes.every(row => p.support.operations.includes(row.operation) && p.support.syntaxes.includes(row.inputSyntax) && p.support.syntaxes.includes(row.outputSyntax)) &&
    p.support.operations.every(operation => p.support.routes.some(row => row.operation === operation)) && p.support.syntaxes.every(syntax => p.support.routes.some(row => row.inputSyntax === syntax || row.outputSyntax === syntax)), "operation/syntax directions are not completely declared")
  ensure(p.relatedControls.every(id => id.startsWith("control:")), "technology/control relationship has the wrong role")
  unique(p.engine.codePins.map(pinKey), "engine source pin")
  const context = p.support.context
  if (context.mode === "PINNED_CONTEXT_PROCESSOR") {
    ensure(context.imports === "PINNED_CONTEXT_ONLY" && context.operations !== undefined &&
      context.operations.every(operation => p.support.operations.includes(operation)) && p.disposition === "IMPLEMENTED_BOUNDED", "pinned context operations are not completely declared")
    unique(context.operations, "pinned context operation")
  } else ensure(context.imports === "NO_AUTO_IMPORTS" && context.operations === undefined, "legacy context declaration cannot enable pinned imports")
  if (p.disposition === "IMPLEMENTED_BOUNDED") ensure(p.engine.kind === "USL_NATIVE" && p.engine.codePins.length > 0 && p.support.operations.length > 0, "bounded implementation lacks source/operation declaration")
  else if (p.disposition === "DELEGATED_TEST_TOOLING") ensure(p.engine.kind === "EXTERNAL_TEST_TOOLING" && p.engine.codePins.length > 0 && p.support.operations.length > 0 && p.suite.scope === "REPOSITORY_FIXTURE_ONLY", "delegation is not pinned repository test tooling")
  else if (p.disposition === "DELEGATED_OWNER_RUNTIME") ensure(p.engine.kind === "REGISTERED_OWNER_ENGINE" && p.engine.codePins.length > 0 && p.support.operations.length > 0, "runtime delegation lacks its registered owner engine contract")
  else ensure(p.engine.kind === "NONE" && !p.engine.codePins.length && !p.support.operations.length && !p.support.syntaxes.length && !p.support.terms.length, "unsupported/research profile claims an implementation")
  ensure(p.engine.kind === "NONE" ? p.engine.id === null && p.engine.versionPin === null && p.engine.sourceCommit === null : p.engine.id !== null && p.engine.versionPin !== null && p.engine.sourceCommit !== null, "engine pin completeness mismatch")
  if (p.lossReport.mode === "NO_TRANSFORM") ensure(!p.lossReport.lost.length, "non-transforming profile declares dropped data")
  if (p.lossReport.mode === "LOSSLESS_WITHIN_PROFILE") ensure(!p.lossReport.lost.length && p.lossReport.evidencePins.length > 0, "losslessness lacks a scoped evidence pin")
}
/** Hashes JSON declarations; this is neither RDFC nor source/semantic verification. */
export function createStandardProfile(input: unknown): StandardProfile {
  const body = bodySchema.parse(contractSnapshot(input, 4 * 1024 * 1024)); checkBody(body)
  return freezeContract({ ...body, digest: contractDigest(body) })
}
export function parseStandardProfileRegistry(input: unknown): StandardProfileRegistry {
  const raw = registrySchema.parse(contractSnapshot(input, 4 * 1024 * 1024)), profiles = raw.profiles.map(value => {
    const p = profileSchema.parse(value), { digest, ...body } = p; checkBody(body)
    ensure(contractDigest(body) === digest, "profile digest mismatch"); return freezeContract(p)
  })
  unique(raw.inputs.map(pinKey), "input snapshot"); unique(profiles.map(p => key(p.id, p.version)), "profile version")
  unique(raw.active.map(s => s.coverageId), "active coverage ID")
  ensure(STANDARD_BASELINE_IDS.every(id => raw.active.some(s => s.coverageId === id)), "missing original coverage item")
  const versions = new Map<string, StandardProfile[]>(), inputs = new Set(raw.inputs.map(pinKey))
  for (const p of profiles) {
    ensure(inputs.has(pinKey({ path: p.origin.sourcePath, digest: p.origin.sourceDigest })), "profile source is not a pinned registry input")
    const group = versions.get(p.id) ?? []; group.push(p); versions.set(p.id, group)
  }
  for (const group of versions.values()) {
    group.sort((a, b) => a.version - b.version)
    ensure(group.every((p, i) => p.version === i + 1 && p.coverageId === group[0]!.coverageId), "profile history was dropped or identity was reassigned")
  }
  for (const selected of raw.active) ensure(profiles.some(p => p.id === selected.profileId && p.version === selected.version && p.digest === selected.profileDigest && p.coverageId === selected.coverageId), "active profile pin does not resolve")
  return freezeContract({ ...raw, profiles })
}
const requestSchema = selectionSchema.extend({ schema: z.literal("usl-standard-profile-request/v1"), registryDigest: hash,
  operation: text, inputSyntax: text, outputSyntax: text, terms: z.array(contractIri).max(256).default([]), requireTermSemantics: z.boolean().default(false),
  entailment: text.default("NONE"), contextLoading: z.enum(["NONE", "PINNED", "REMOTE"]).default("NONE"),
  executionContext: z.enum(["RUNTIME", "REPOSITORY_FIXTURE"]).default("RUNTIME"), requireNormativeBody: z.boolean().default(false),
  requireLossless: z.boolean().default(true), acknowledgedLossDigest: hash.optional(),
  declaredResources: z.strictObject({ inputBytes: z.number().int().nonnegative(), outputBytes: z.number().int().nonnegative(), items: z.number().int().nonnegative(), durationMs: z.number().int().positive() }) })
/** A declared match is a planning result. Consumers must meter actual bytes and obtain owner authority separately. */
export function evaluateStandardProfile(registryInput: unknown, requestInput: unknown) {
  const registry = parseStandardProfileRegistry(registryInput), r = requestSchema.parse(contractSnapshot(requestInput)), reasons: string[] = []
  if (contractDigest(registry) !== r.registryDigest) reasons.push("REGISTRY_PIN_MISMATCH")
  const active = registry.active.find(s => s.coverageId === r.coverageId)
  if (!active || active.profileId !== r.profileId || active.version !== r.version || active.profileDigest !== r.profileDigest) reasons.push("ACTIVE_PROFILE_PIN_MISMATCH")
  const p = registry.profiles.find(p => p.coverageId === r.coverageId && p.id === r.profileId && p.version === r.version && p.digest === r.profileDigest)
  if (!p) reasons.push("PROFILE_VERSION_UNKNOWN")
  else {
    if (p.disposition === "UNSUPPORTED" || p.disposition === "RESEARCH_REQUIRED") reasons.push(p.disposition)
    if (p.disposition === "DELEGATED_TEST_TOOLING" && r.executionContext !== "REPOSITORY_FIXTURE") reasons.push("TEST_TOOLING_IS_NOT_A_RUNTIME_ENGINE")
    if (!p.support.operations.includes(r.operation)) reasons.push("OPERATION_NOT_SUPPORTED")
    if (!p.support.syntaxes.includes(r.inputSyntax) || !p.support.syntaxes.includes(r.outputSyntax)) reasons.push("SYNTAX_NOT_SUPPORTED")
    if (!p.support.routes.some(row => row.operation === r.operation && row.inputSyntax === r.inputSyntax && row.outputSyntax === r.outputSyntax)) reasons.push("OPERATION_SYNTAX_DIRECTION_NOT_SUPPORTED")
    if (r.terms.some(term => !p.support.terms.includes(term))) reasons.push("TERM_NOT_DECLARED")
    if (r.requireTermSemantics && p.support.termSemantics !== "EXPLICIT_PROCESSOR_PROFILE") reasons.push("TERM_SEMANTICS_NOT_IMPLEMENTED")
    if (!p.support.entailments.includes(r.entailment)) reasons.push("ENTAILMENT_NOT_SUPPORTED")
    if (r.contextLoading === "REMOTE") reasons.push("REMOTE_CONTEXT_NOT_ALLOWED")
    if (r.contextLoading === "PINNED" && (p.support.context.mode !== "PINNED_CONTEXT_PROCESSOR" || !p.support.context.operations?.includes(r.operation))) reasons.push("PINNED_CONTEXT_OPERATION_NOT_DECLARED")
    if (r.requireNormativeBody && p.editions.some(source => source.normativeAccess !== "FULL_NORMATIVE_BODY" || source.normativeBodyDigest === null)) reasons.push("NORMATIVE_BODY_NOT_AVAILABLE")
    if (r.requireLossless && !["NO_TRANSFORM", "LOSSLESS_WITHIN_PROFILE"].includes(p.lossReport.mode)) reasons.push("LOSSLESS_NOT_ESTABLISHED")
    if (!["NO_TRANSFORM", "LOSSLESS_WITHIN_PROFILE"].includes(p.lossReport.mode) && r.acknowledgedLossDigest !== contractDigest(p.lossReport)) reasons.push("LOSS_REPORT_NOT_ACKNOWLEDGED")
    const b = p.budgets, d = r.declaredResources
    if (d.inputBytes > b.maxInputBytes || d.outputBytes > b.maxOutputBytes || d.items > b.maxItems || d.durationMs > b.maxDurationMs) reasons.push("DECLARED_RESOURCE_BUDGET_EXCEEDED")
  }
  return freezeContract({ schema: "usl-standard-profile-selection/v1" as const,
    status: reasons.length ? "HOLD" as const : ["DELEGATED_TEST_TOOLING", "DELEGATED_OWNER_RUNTIME"].includes(p!.disposition) ? "DELEGATION_REQUIRED" as const : "DECLARATION_MATCH" as const,
    reasons, registryDigest: contractDigest(registry), selection: { coverageId: r.coverageId, profileId: r.profileId, version: r.version, profileDigest: r.profileDigest },
    lossReportDigest: p ? contractDigest(p.lossReport) : null, engine: p?.engine ?? null,
    actualExecution: "NOT_PERFORMED" as const, actualResources: "NOT_MEASURED" as const, authority: "NOT_GRANTED" as const, semanticTruth: "NOT_EVALUATED" as const })
}
const transitionSchema = z.strictObject({ schema: z.literal("usl-standard-profile-migration/v1"), coverageId,
  from: selectionSchema, to: selectionSchema, sourcePreservation: z.literal("REQUIRED"), targetLossReportDigest: hash })
/** Append-only definitions plus explicit selection-change plans; no data migration or activation is executed. */
export function validateStandardRegistryTransition(beforeInput: unknown, afterInput: unknown, plansInput: unknown) {
  const before = parseStandardProfileRegistry(beforeInput), after = parseStandardProfileRegistry(afterInput)
  const plans = z.array(transitionSchema).max(74).parse(contractSnapshot(plansInput))
  ensure(before.id === after.id && after.revision === before.revision + 1, "registry identity/revision transition mismatch")
  ensure(before.inputs.every(p => after.inputs.some(q => pinKey(p) === pinKey(q))), "historical input snapshot was removed")
  for (const p of before.profiles) ensure(after.profiles.some(q => q.id === p.id && q.version === p.version && q.digest === p.digest), "existing profile version was rewritten or removed")
  unique(plans.map(p => p.coverageId), "migration coverage ID")
  const changed: string[] = []
  for (const from of before.active) {
    const to = after.active.find(s => s.coverageId === from.coverageId)!
    if (contractDigest(from) === contractDigest(to)) continue
    const plan = plans.find(p => p.coverageId === from.coverageId)
    ensure(plan && plan.from.coverageId === plan.coverageId && plan.to.coverageId === plan.coverageId && contractDigest(plan.from) === contractDigest(from) && contractDigest(plan.to) === contractDigest(to), "selection change lacks its exact migration plan")
    const target = after.profiles.find(p => p.id === to.profileId && p.version === to.version)!
    ensure(plan.targetLossReportDigest === contractDigest(target.lossReport), "migration target loss report mismatch")
    changed.push(from.coverageId)
  }
  ensure(plans.length === changed.length, "migration plan does not correspond to a selection change")
  return freezeContract({ status: "DECLARATION_TRANSITION_REVIEWED" as const, changed, from: contractDigest(before), to: contractDigest(after),
    sourcePreservation: "REQUIRED" as const, actualMigration: "NOT_PERFORMED" as const, authority: "NOT_GRANTED" as const })
}
