/** Append CP19's bounded SKOS integrity declaration without rewriting the immutable CP09 baseline. */
import { execFileSync } from "node:child_process"
import { lstat, readFile, writeFile } from "node:fs/promises"
import { parseArgs } from "node:util"
import { resolve } from "node:path"
import { contractDigest } from "../src/contract-core.js"
import { createHash } from "node:crypto"
import { createStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"
import { sourceClosure } from "./source-closure.js"

const byteDigest = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const root = resolve(import.meta.dirname, ".."), registryPath = "research/standard-profiles/registry.json"
const { values } = parseArgs({ options: { check: { type: "boolean" }, "source-commit": { type: "string" }, migration: { type: "string" }, help: { type: "boolean" } }, allowPositionals: false })
if (values.help) { console.log("usage: record-skos-profile.ts (--source-commit SHA | --check) [--migration research/standard-profiles/NAME.json]"); process.exit(0) }
const migrationPath = values.migration ?? "research/standard-profiles/skos-migration.json"
if (!/^research\/standard-profiles\/[A-Za-z0-9_-]+\.json$/u.test(migrationPath)) throw new Error("migration record must have a selected filename below research/standard-profiles")
if (Boolean(values.check) === Boolean(values["source-commit"])) throw new Error("select exactly --source-commit or --check")
// Immutability is checked before inspecting current runtime bytes. A later
// implementation must still refuse to overwrite an older migration record.
if (!values.check && await lstat(resolve(root, migrationPath)).then(() => true, error => {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
  throw error
})) throw new Error("existing migration records are immutable; select a new migration filename")
const existing = JSON.parse(await readFile(resolve(root, registryPath), "utf8")), recorded = values.check ? JSON.parse(await readFile(resolve(root, migrationPath), "utf8")) : null
const commit = values["source-commit"] ?? recorded?.sourceCommit
if (typeof commit !== "string" || !/^[a-f0-9]{40}$/u.test(commit) || execFileSync("git", ["rev-parse", commit + "^{commit}"], { cwd: root, encoding: "utf8" }).trim() !== commit) throw new Error("source commit must be an exact existing commit")
const blob = (path: string) => execFileSync("git", ["show", `${commit}:${path}`], { cwd: root, maxBuffer: 8 * 1024 * 1024 })
const pin = (path: string) => {
  const entry = execFileSync("git", ["ls-tree", "-z", commit, "--", path], { cwd: root, encoding: "utf8" })
  if (!/^(?:100644|100755) blob /u.test(entry) || !entry.endsWith("\t" + path + "\0")) throw new Error("profile source must be a pinned regular Git blob")
  return { path, digest: byteDigest(blob(path)) }
}
const beforeBytes = blob(registryPath), before = parseStandardProfileRegistry(JSON.parse(beforeBytes.toString("utf8")))
const entries = ["src/addons/standard-profile-adapters.ts"]
const configuration = ["package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json"]
const runtimePaths: string[] = values.check ? recorded.runtimePaths : [...new Set([...sourceClosure(root, entries), ...configuration])].sort()
if (!Array.isArray(runtimePaths) || runtimePaths.length > 64 || ![...entries, ...configuration, "src/addons/standard-interchange-model.ts", "src/contract-core.ts"].every(p => runtimePaths.includes(p)) ||
    runtimePaths.some(p => typeof p !== "string" || p.split("/").some(x => !x || x === "." || x === "..") || (!/^src\/.+\.(?:ts|js)$/u.test(p) && !configuration.includes(p)))) throw new Error("invalid historical runtime source paths")
const evidencePaths = ["docs/STANDARD_PROFILE_ADAPTERS.md", "test/standard-profile-adapters.test.ts", "test/fixtures/standard-profile-adapters/eval.json",
  "test/fixtures/standard-profile-adapters/negative-control.json", "test/fixtures/standard-profile-adapters/provider.cjs", "scripts/evaluate-standard-profile-adapters.ts"]
const codePins = runtimePaths.map(pin), evidencePins = evidencePaths.map(pin)
if (!values.check) for (const p of [...codePins, ...evidencePins]) if (byteDigest(await readFile(resolve(root, p.path))) !== p.digest) throw new Error("commit runtime/evidence source changes before recording the profile")
const after = { ...structuredClone(before), profiles: [...before.profiles] }, plans = []
const SKOS = "http://www.w3.org/2004/02/skos/core#", inputSyntax = "usl-rdf-dataset/v1"
const relationEntailment = "SKOS_S4_TO_S8_S19_TO_S26_S29_S31_S33_S39_TO_S45_ONLY"
const routes = [
  { operation: "skos.validate-tagged-labels", inputSyntax, outputSyntax: "usl-skos-label-result/v1" },
  { operation: "skos.validate-relations", inputSyntax, outputSyntax: "usl-skos-relation-result/v1" },
]
const terms = ["Concept", "ConceptScheme", "Collection", "OrderedCollection", "prefLabel", "altLabel", "hiddenLabel", "inScheme", "hasTopConcept", "topConceptOf",
  "semanticRelation", "broader", "narrower", "related", "broaderTransitive", "narrowerTransitive", "member", "memberList",
  "mappingRelation", "closeMatch", "exactMatch", "broadMatch", "narrowMatch", "relatedMatch"].map(t => SKOS + t)
const sourceRecord = { id: "source:usl-skos-integrity-profile:v1", title: "USL bounded SKOS integrity-condition contract v1",
  path: "docs/STANDARD_PROFILE_ADAPTERS.md", sourceCommit: commit, publicationStatus: "LOCAL_CONTRACT", checkedOn: "2026-11-11", access: "LOCAL_SOURCE",
  fact: "validateSkosTaggedLabels checks S13/S14 on explicit language-tagged labels; validateSkosRelations checks S9/S27/S37/S46 with the named SKOS data-model statements, on one selected graph.",
  limit: "All six SKOS Reference integrity conditions are addressed only within these bounds. No owl:sameAs, user sub-properties, cross-graph merging, untagged labels, errata review, SKOS-XL, SSSOM, exchange mapping or identity merging." }
for (const coverageId of ["assessment:skos"]) {
  const from = before.active.find(s => s.coverageId === coverageId)!, prior = before.profiles.find(p => p.id === from.profileId && p.version === from.version)!
  const { digest: _, ...base } = prior
  const edition = { sourceId: sourceRecord.id, sourceRecord, sourceDigest: contractDigest(sourceRecord), publicationClass: "LOCAL_CONTRACT", normativeAccess: "LOCAL_SOURCE", normativeBodyDigest: null,
    freshness: "RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION" }
  const next = createStandardProfile({ ...base, version: from.version + 1, disposition: "IMPLEMENTED_BOUNDED",
    scope: "In-process validateSkosTaggedLabels (S13, S14; no entailment) and validateSkosRelations (S9, S27, S37, S46; named SKOS statements only) over one selected graph of a CP10 RDF dataset. Operation names are declaration aliases for these two SDK functions.",
    limitation: "conforms covers only the listed conditions. Untagged labels are rejected as outside the label profile. No owl:sameAs, user-defined sub-properties, cross-graph merging, SKOS-XL, scheme completeness, exchange mapping, SSSOM or identity merge; the SKOS errata document was not reviewed. No wall-time or CPU isolation; relation path search stops at maxWork.",
    editions: [...prior.editions, edition],
    support: { terms, termSemantics: "EXPLICIT_PROCESSOR_PROFILE", syntaxes: [...new Set(routes.flatMap(r => [r.inputSyntax, r.outputSyntax]))].sort(),
      operations: routes.map(r => r.operation), routes, entailments: ["NONE", relationEntailment],
      context: { mode: "NO_CONTEXT_PROCESSOR", remoteLoading: "FORBIDDEN", imports: "NO_AUTO_IMPORTS" } },
    engine: { kind: "USL_NATIVE", id: "urn:usl:skos-integrity:v1", versionPin: "git:" + commit, sourceCommit: commit, codePins },
    suite: { scope: "REPOSITORY_FIXTURE_ONLY", definitions: ["test/standard-profile-adapters.test.ts", "test/fixtures/standard-profile-adapters/eval.json"], executionForRegistryVersion: "NOT_RUN", conformance: "NOT_ESTABLISHED_BY_REGISTRY" },
    lossReport: { mode: "NO_TRANSFORM", preserved: ["Input dataset, blank-node scopes and named graphs are read only; violations cite input quad indices"],
      lost: [], unproven: ["Independent SKOS conformance suite and errata", "Semantics beyond the six integrity conditions; a registry declaration does not execute its fixtures"], evidencePins },
    budgets: { maxInputBytes: 4 * 1024 * 1024, maxOutputBytes: 1024 * 1024, maxItems: 20000, maxDurationMs: 15000, basis: "REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT" },
    followup: { owner: "USL_PROFILE_OWNER", packageIds: ["package:CP19", "package:CP20", "package:CP23"],
      required: "Independent conformance evidence, untagged-label and SKOS-XL decisions, and the separate SSSOM/mapping exchange item (technology:S12) remain open. This declaration grants no access." },
  })
  after.profiles.push(next)
  const to = { coverageId, profileId: next.id, version: next.version, profileDigest: next.digest }
  after.active[after.active.findIndex(s => s.coverageId === coverageId)] = to
  plans.push({ schema: "usl-standard-profile-migration/v1", coverageId, from, to, sourcePreservation: "REQUIRED", targetLossReportDigest: contractDigest(next.lossReport) })
}
after.revision++
for (const p of evidencePins) if (!after.inputs.some(q => q.path === p.path && q.digest === p.digest)) after.inputs.push(p)
const reviewed = validateStandardRegistryTransition(before, after, plans)
const migration = { schema: "usl-skos-profile-migration/v1", authority: "SECONDARY_AI", sourceCommit: commit, runtimePaths,
  before: { revision: before.revision, path: registryPath, byteDigest: byteDigest(beforeBytes), digest: contractDigest(before) },
  after: { revision: after.revision, digest: contractDigest(after) }, plans, reviewed, actualProcessorExecution: "NOT_PERFORMED_BY_THIS_SCRIPT" }
if (values.check) {
  if (contractDigest(recorded) !== contractDigest(migration)) throw new Error("SKOS migration record differs from pinned inputs")
  const current = parseStandardProfileRegistry(existing)
  if (current.id !== after.id || current.revision < after.revision || (current.revision === after.revision && contractDigest(current) !== contractDigest(after)) ||
      after.profiles.some(p => !current.profiles.some(q => q.id === p.id && q.version === p.version && q.digest === p.digest)) ||
      after.inputs.some(p => !current.inputs.some(q => p.path === q.path && p.digest === q.digest))) throw new Error("historical SKOS registry transition was rewritten")
} else {
  const exists = await lstat(resolve(root, migrationPath)).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error })
  if (exists) throw new Error("existing migration records are immutable; select a new migration filename")
  if (contractDigest(parseStandardProfileRegistry(existing)) !== contractDigest(before)) throw new Error("registry changed since the pinned source commit")
  await writeFile(resolve(root, registryPath), JSON.stringify(after, null, 2) + "\n")
  await writeFile(resolve(root, migrationPath), JSON.stringify(migration, null, 2) + "\n")
}
console.log(JSON.stringify({ mode: values.check ? "HISTORICAL_DECLARATION_MIGRATION_CHECKED" : "DECLARATION_MIGRATION_RECORDED", sourceCommit: commit,
  changed: reviewed.changed, fromRevision: before.revision, toRevision: after.revision, actualExecution: "NOT_PERFORMED", authority: "NOT_GRANTED" }))
