/** Append CP08's bounded declarations without rewriting the immutable CP09 baseline. */
import { execFileSync } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { parseArgs } from "node:util"
import { resolve } from "node:path"
import { contractDigest } from "../src/contract-core.js"
import { fragmentByteDigest } from "../src/addons/fragment-bindings.js"
import { createStandardProfile, parseStandardProfileRegistry, validateStandardRegistryTransition } from "../src/addons/standard-profiles.js"
import { sourceClosure } from "./source-closure.js"

const root = resolve(import.meta.dirname, ".."), registryPath = "research/standard-profiles/registry.json"
const { values } = parseArgs({ options: { check: { type: "boolean" }, "source-commit": { type: "string" }, migration: { type: "string" }, help: { type: "boolean" } }, allowPositionals: false })
if (values.help) { console.log("usage: record-fragment-profile.ts (--source-commit SHA | --check) [--migration research/standard-profiles/NAME.json]"); process.exit(0) }
const migrationPath = values.migration ?? "research/standard-profiles/fragment-migration.json"
if (!/^research\/standard-profiles\/[A-Za-z0-9_-]+\.json$/u.test(migrationPath)) throw new Error("migration record must have a selected filename below research/standard-profiles")
if (Boolean(values.check) === Boolean(values["source-commit"])) throw new Error("select exactly --source-commit or --check")
const existing = JSON.parse(await readFile(resolve(root, registryPath), "utf8")), recorded = values.check ? JSON.parse(await readFile(resolve(root, migrationPath), "utf8")) : null
const commit = values["source-commit"] ?? recorded?.sourceCommit
if (typeof commit !== "string" || !/^[a-f0-9]{40}$/u.test(commit) || execFileSync("git", ["rev-parse", commit + "^{commit}"], { cwd: root, encoding: "utf8" }).trim() !== commit) throw new Error("source commit must be an exact existing commit")
const blob = (path: string) => execFileSync("git", ["show", `${commit}:${path}`], { cwd: root, maxBuffer: 8 * 1024 * 1024 })
const pin = (path: string) => {
  const entry = execFileSync("git", ["ls-tree", "-z", commit, "--", path], { cwd: root, encoding: "utf8" })
  if (!/^(?:100644|100755) blob /u.test(entry) || !entry.endsWith("\t" + path + "\0")) throw new Error("profile source must be a pinned regular Git blob")
  return { path, digest: fragmentByteDigest(blob(path)) }
}
const beforeBytes = blob(registryPath), before = parseStandardProfileRegistry(JSON.parse(beforeBytes.toString("utf8")))
const runtimePaths: string[] = values.check ? recorded.runtimePaths : [...new Set([...sourceClosure(root, ["src/addons/fragment-bindings.ts", "src/addons/fragment-local.ts"]), "package.json", "package-lock.json", "tsconfig.json"])].sort()
if (!Array.isArray(runtimePaths) || runtimePaths.length > 64 || !["src/addons/fragment-bindings.ts", "src/addons/fragment-local.ts", "package.json", "package-lock.json", "tsconfig.json"].every(p => runtimePaths.includes(p)) ||
    runtimePaths.some(p => typeof p !== "string" || p.split("/").some(x => !x || x === "." || x === "..") || (!/^src\/.+\.(?:ts|js)$/u.test(p) && !["package.json", "package-lock.json", "tsconfig.json"].includes(p)))) throw new Error("invalid historical runtime source paths")
const evidencePaths = ["docs/FRAGMENT_BINDINGS.md", "test/fragment-bindings.test.ts", "test/fragment-local.test.ts"]
const codePins = runtimePaths.map(pin), evidencePins = evidencePaths.map(pin)
if (!values.check) for (const p of [...codePins, ...evidencePins]) if (fragmentByteDigest(await readFile(resolve(root, p.path))) !== p.digest) throw new Error("commit runtime/evidence source changes before recording the profile")
const after = { ...structuredClone(before), profiles: [...before.profiles] }, plans = []
const routes = [
  { operation: "createFragmentAnchor", inputSyntax: "usl-fragment-anchor-input/v1+utf8-bytes", outputSyntax: "usl-fragment-anchor/v1" },
  { operation: "createFragmentResolver.search", inputSyntax: "usl-fragment-search/v1+usl-fragment-anchor/v1", outputSyntax: "usl-fragment-observation/v1" },
  { operation: "createFragmentResolver.readMatch", inputSyntax: "PROCESS_LOCAL_FRAGMENT_OBSERVATION_AND_CANDIDATE_V1", outputSyntax: "usl-fragment-read/v1" },
]
const sourceRecord = { id: "source:annotation:2017-text-selectors", title: "Web Annotation Data Model — text quote and position selectors",
  url: "https://www.w3.org/TR/2017/REC-annotation-model-20170223/#text-quote-selector", publicationStatus: "W3C_RECOMMENDATION_2017-02-23", checkedOn: "2026-11-09",
  access: "PUBLIC_SPEC_SECTIONS", fact: "Exact text and surrounding context locate text ranges; text positions use Unicode code points.",
  limit: "This implementation handles pinned UTF-8 source text only, with host Intl grapheme boundaries; not full Annotation/JSON-LD/DOM/media conformance." }
for (const coverageId of ["assessment:annotation", "technology:S37"]) {
  const from = before.active.find(s => s.coverageId === coverageId)!, prior = before.profiles.find(p => p.id === from.profileId && p.version === from.version)!
  const { digest: _, ...base } = prior
  const edition = { sourceId: sourceRecord.id, sourceRecord, sourceDigest: contractDigest(sourceRecord), publicationClass: "RECOMMENDATION", normativeAccess: "PUBLIC_SECTIONS", normativeBodyDigest: null,
    freshness: "RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION" }
  const next = createStandardProfile({ ...base, version: from.version + 1, disposition: "IMPLEMENTED_BOUNDED",
    scope: "Pinned UTF-8 plain/Markdown source-text quote capture, exhaustive owner-scoped re-anchoring and explicitly selected fragment reads. Source paths and callbacks are separately registered; origin bytes are required.",
    limitation: "No HTML/XML rendering, DOM/CSS/XPath/SVG/media selector processor, JSON-LD context loader, Unicode normalization, semantic identity inference or automatic binding mutation. Grapheme behavior records the host Node/ICU/Unicode/locale runtime.",
    editions: prior.editions.some(e => e.sourceId === edition.sourceId && e.sourceDigest === edition.sourceDigest) ? prior.editions : [...prior.editions, edition],
    support: { terms: ["TextQuoteSelector", "TextPositionSelector", "exact", "prefix", "suffix", "start", "end"].map(t => "http://www.w3.org/ns/oa#" + t),
      termSemantics: "EXPLICIT_PROCESSOR_PROFILE", syntaxes: [...new Set(routes.flatMap(r => [r.inputSyntax, r.outputSyntax]))].sort(), operations: routes.map(r => r.operation), routes, entailments: ["NONE"],
      context: { mode: "NO_CONTEXT_PROCESSOR", remoteLoading: "FORBIDDEN", imports: "NO_AUTO_IMPORTS" } },
    engine: { kind: "USL_NATIVE", id: "urn:usl:engine:fragment-bindings/v1", versionPin: "git:" + commit, sourceCommit: commit, codePins },
    suite: { scope: "REPOSITORY_FIXTURE_ONLY", definitions: evidencePaths.filter(p => p.endsWith(".test.ts")), executionForRegistryVersion: "NOT_RUN", conformance: "NOT_ESTABLISHED_BY_REGISTRY" },
    lossReport: { mode: "NO_TRANSFORM", preserved: ["Original fragment ID, source/revision/representation byte pins and provenance", "Every exact scoped candidate on complete searches; incomplete search remains HOLD", "Selected UTF-8 bytes; input source data is not rewritten"],
      lost: [], unproven: ["Semantic entity identity, owner authorization and full Web Annotation conformance", "Rendered markup and general standard selector/state processing"], evidencePins },
    budgets: { maxInputBytes: 64 * 1024 * 1024, maxOutputBytes: 256 * 1024, maxItems: 128, maxDurationMs: 15_000, basis: "REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT" },
    followup: { owner: "USL_PROFILE_OWNER", packageIds: ["package:CP19", "package:CP20", "package:CP23"], required: "General selector/state/rendering profiles and independent conformance remain separate; this declaration does not execute a processor or grant access." },
  })
  after.profiles.push(next)
  const to = { coverageId, profileId: next.id, version: next.version, profileDigest: next.digest }
  after.active[after.active.findIndex(s => s.coverageId === coverageId)] = to
  plans.push({ schema: "usl-standard-profile-migration/v1", coverageId, from, to, sourcePreservation: "REQUIRED", targetLossReportDigest: contractDigest(next.lossReport) })
}
after.revision++
for (const p of evidencePins) if (!after.inputs.some(q => q.path === p.path && q.digest === p.digest)) after.inputs.push(p)
const reviewed = validateStandardRegistryTransition(before, after, plans)
const migration = { schema: "usl-fragment-profile-migration/v1", authority: "SECONDARY_AI", sourceCommit: commit, runtimePaths,
  before: { revision: before.revision, path: registryPath, byteDigest: fragmentByteDigest(beforeBytes), digest: contractDigest(before) },
  after: { revision: after.revision, digest: contractDigest(after) }, plans, reviewed, actualProcessorExecution: "NOT_PERFORMED_BY_THIS_SCRIPT" }
if (values.check) {
  if (contractDigest(recorded) !== contractDigest(migration)) throw new Error("fragment migration record differs from pinned inputs")
  const current = parseStandardProfileRegistry(existing)
  if (current.id !== after.id || current.revision < after.revision || (current.revision === after.revision && contractDigest(current) !== contractDigest(after)) ||
      after.profiles.some(p => !current.profiles.some(q => q.id === p.id && q.version === p.version && q.digest === p.digest)) ||
      after.inputs.some(p => !current.inputs.some(q => p.path === q.path && p.digest === q.digest))) throw new Error("historical fragment registry transition was rewritten")
} else {
  const exists = await readFile(resolve(root, migrationPath)).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error })
  if (exists) throw new Error("existing migration records are immutable; select a new migration filename")
  if (contractDigest(parseStandardProfileRegistry(existing)) !== contractDigest(before)) throw new Error("registry changed since the pinned source commit")
  await writeFile(resolve(root, registryPath), JSON.stringify(after, null, 2) + "\n")
  await writeFile(resolve(root, migrationPath), JSON.stringify(migration, null, 2) + "\n")
}
console.log(JSON.stringify({ mode: values.check ? "HISTORICAL_DECLARATION_MIGRATION_CHECKED" : "DECLARATION_MIGRATION_RECORDED", sourceCommit: commit,
  changed: reviewed.changed, fromRevision: before.revision, toRevision: after.revision, actualExecution: "NOT_PERFORMED", authority: "NOT_GRANTED" }))
