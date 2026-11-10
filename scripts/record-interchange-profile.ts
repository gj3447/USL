/** Append CP10's domain interchange declarations without rewriting the immutable CP09 baseline. */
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
if (values.help) { console.log("usage: record-interchange-profile.ts (--source-commit SHA | --check) [--migration research/standard-profiles/NAME.json]"); process.exit(0) }
const migrationPath = values.migration ?? "research/standard-profiles/interchange-migration.json"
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
const entries = ["standard-interchange", "standard-interchange-model", "standard-interchange-lpg", "standard-interchange-process", "standard-interchange-worker"].map(n => `src/addons/${n}.ts`)
const configuration = ["package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json"]
const runtimePaths: string[] = values.check ? recorded.runtimePaths : [...new Set([...sourceClosure(root, entries), ...configuration])].sort()
if (!Array.isArray(runtimePaths) || runtimePaths.length > 64 || ![...entries, ...configuration, "src/cli-process.ts", "src/process-locks.ts", "src/contract-core.ts", "src/json-data.ts"].every(p => runtimePaths.includes(p)) ||
    runtimePaths.some(p => typeof p !== "string" || p.split("/").some(x => !x || x === "." || x === "..") || (!/^src\/.+\.(?:ts|js)$/u.test(p) && !configuration.includes(p)))) throw new Error("invalid historical runtime source paths")
const corpusPath = "research/standard-interchange/corpus.json"
const corpus = JSON.parse(blob(corpusPath).toString("utf8")) as { sources: { path: string; sha256: string }[] }
if (!Array.isArray(corpus.sources) || corpus.sources.length > 48) throw new Error("invalid selected corpus")
const fixtures = corpus.sources.map(s => {
  if (typeof s.path !== "string" || !/^[A-Za-z0-9_.\/-]+$/.test(s.path) || s.path.split("/").some(p => !p || p === "." || p === "..")) throw new Error("unsafe corpus path")
  const path = "research/standard-interchange/fixtures/" + s.path
  if (byteDigest(blob(path)) !== "sha256:" + s.sha256) throw new Error("pinned corpus bytes changed")
  return path
})
const evidencePaths = ["docs/STANDARD_INTERCHANGE.md", "test/standard-interchange.test.ts", "test/cli-package-bin.integration.ts", corpusPath, ...fixtures]
const codePins = runtimePaths.map(pin), evidencePins = evidencePaths.map(pin)
if (!values.check) for (const p of [...codePins, ...evidencePins]) if (byteDigest(await readFile(resolve(root, p.path))) !== p.digest) throw new Error("commit runtime/evidence source changes before recording the profile")
const after = { ...structuredClone(before), profiles: [...before.profiles] }, plans = []
type Route = { operation: string; inputSyntax: string; outputSyntax: string }
const model = "usl-rdf-dataset/v1", ld = "application/ld+json;profile=usl-jsonld11/v1", lpg = "usl-domain-lpg/v1"
const rdfRoutes: Route[] = ["N-Triples", "N-Quads", "Turtle", "TriG"].flatMap(syntax => [
  { operation: "read-rdf", inputSyntax: syntax, outputSyntax: model },
  { operation: "write-rdf", inputSyntax: model, outputSyntax: syntax },
])
const jsonRoutes: Route[] = [
  ...["expand", "compact", "flatten"].map(action => ({ operation: "jsonld." + action, inputSyntax: ld, outputSyntax: ld })),
  { operation: "jsonld.to-rdf", inputSyntax: ld, outputSyntax: model },
  { operation: "jsonld.from-rdf", inputSyntax: model, outputSyntax: ld },
]
const lpgRoutes: Route[] = [
  { operation: "lpg-to-rdf", inputSyntax: lpg, outputSyntax: model },
  { operation: "rdf-to-lpg", inputSyntax: model, outputSyntax: lpg },
]
const profiles = [
  { coverageId: "assessment:rdf-model", routes: rdfRoutes },
  { coverageId: "assessment:rdf-syntax", routes: rdfRoutes },
  { coverageId: "assessment:jsonld-processing", routes: jsonRoutes },
  { coverageId: "assessment:lpg", routes: lpgRoutes },
  { coverageId: "assessment:nary", routes: lpgRoutes },
  { coverageId: "technology:S09", routes: [...rdfRoutes, ...jsonRoutes] },
]
const contextOperations = ["jsonld.expand", "jsonld.compact", "jsonld.flatten", "jsonld.to-rdf"]
const sourceRecord = { id: "source:usl-interchange-profile:v1", title: "USL domain interchange selected profile v1",
  path: "docs/STANDARD_INTERCHANGE.md", sourceCommit: commit, publicationStatus: "LOCAL_CONTRACT", checkedOn: "2026-11-10",
  access: "LOCAL_SOURCE", fact: "Explicit RDF 1.1, JSON-LD 1.1 and namespaced LPG mappings with first-item rejection and bounded offline processing.",
  limit: "A local selected contract and 14 pinned W3C cases, not full standards/ISO/GQL conformance or owner authority." }
for (const { coverageId, routes } of profiles) {
  const from = before.active.find(s => s.coverageId === coverageId)!, prior = before.profiles.find(p => p.id === from.profileId && p.version === from.version)!
  const { digest: _, ...base } = prior
  const edition = { sourceId: sourceRecord.id, sourceRecord, sourceDigest: contractDigest(sourceRecord), publicationClass: "LOCAL_CONTRACT", normativeAccess: "LOCAL_SOURCE", normativeBodyDigest: null,
    freshness: "RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION" }
  const hasContexts = routes.some(r => contextOperations.includes(r.operation))
  const next = createStandardProfile({ ...base, version: from.version + 1, disposition: "IMPLEMENTED_BOUNDED",
    scope: "Selected domain data interchange through createStandardInterchange.run; declared routes are limited to the pinned RDF/JSON-LD/LPG profile. Actual terms, lexical literals, graph identity, blank scopes and LPG identifiers/properties/roles/provenance are checked independently from USL declarations.",
    limitation: "Reject empty named graphs on syntax conversion, RDF/XML, RDF-star/1.2 terms, N3 rules, framing, generalized RDF, prefix/scope collisions, unknown JSON-LD keywords, lossy metadata and unmapped LPG triples. No GQL/database-specific types, inference, raw layout preservation, automatic owner access or full standard certification.",
    editions: [...prior.editions, edition],
    support: { terms: (coverageId === "assessment:lpg" || coverageId === "assessment:nary" ? ["type", "JSON"] : ["type", "langString", "JSON", "first", "rest", "nil"]).map(t => "http://www.w3.org/1999/02/22-rdf-syntax-ns#" + t),
      termSemantics: "EXPLICIT_PROCESSOR_PROFILE", syntaxes: [...new Set(routes.flatMap(r => [r.inputSyntax, r.outputSyntax]))].sort(),
      operations: [...new Set(routes.map(r => r.operation))], routes, entailments: ["NONE"],
      context: hasContexts ? { mode: "PINNED_CONTEXT_PROCESSOR", remoteLoading: "FORBIDDEN", imports: "PINNED_CONTEXT_ONLY", operations: contextOperations } :
        { mode: "NO_CONTEXT_PROCESSOR", remoteLoading: "FORBIDDEN", imports: "NO_AUTO_IMPORTS" } },
    engine: { kind: "USL_NATIVE", id: "urn:usl:standard-interchange:rdf11-jsonld11-lpg:v1", versionPin: "git:" + commit + ";n3=2.13.12;jsonld=9.0.0", sourceCommit: commit, codePins },
    suite: { scope: "REPOSITORY_FIXTURE_ONLY", definitions: ["test/standard-interchange.test.ts", "test/cli-package-bin.integration.ts", corpusPath], executionForRegistryVersion: "NOT_RUN", conformance: "NOT_ESTABLISHED_BY_REGISTRY" },
    lossReport: { mode: "LOSSLESS_WITHIN_PROFILE", preserved: ["Accepted RDF dataset terms and lexical literals; named graph identity and separately pinned blank-node scopes", "Namespaced LPG IDs, labels, JSON properties, provenance, n-ary role names/ordinals and explicit mapping facts", "Unsupported or lossy domain content is rejected with a path; no partial-success result"],
      lost: [], unproven: ["Source bytes/layout, prefix spelling and serialization-local blank labels are outside dataset fidelity; explicit export label maps are returned", "JSON-LD transformations preserve the selected RDF interpretation, not raw JSON metadata/layout; to-RDF rejects @index and empty graphs", "Entire RDF/JSON-LD/ISO/GQL conformance, semantic entity identity, owner access and cross-OS resource containment"], evidencePins },
    budgets: { maxInputBytes: 2 * 1024 * 1024, maxOutputBytes: 8 * 1024 * 1024, maxItems: 20000, maxDurationMs: 30000, basis: "REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT" },
    followup: { owner: "USL_PROFILE_OWNER", packageIds: ["package:CP11", "package:CP18", "package:CP19", "package:CP20", "package:CP23"],
      required: "Canonical digest/official worst-case budget evidence, engine/extended profiles, independent conformance and integrated release remain separate. This declaration executes nothing and grants no access." },
  })
  after.profiles.push(next)
  const to = { coverageId, profileId: next.id, version: next.version, profileDigest: next.digest }
  after.active[after.active.findIndex(s => s.coverageId === coverageId)] = to
  plans.push({ schema: "usl-standard-profile-migration/v1", coverageId, from, to, sourcePreservation: "REQUIRED", targetLossReportDigest: contractDigest(next.lossReport) })
}
after.revision++
for (const p of evidencePins) if (!after.inputs.some(q => q.path === p.path && q.digest === p.digest)) after.inputs.push(p)
const reviewed = validateStandardRegistryTransition(before, after, plans)
const migration = { schema: "usl-interchange-profile-migration/v1", authority: "SECONDARY_AI", sourceCommit: commit, runtimePaths,
  before: { revision: before.revision, path: registryPath, byteDigest: byteDigest(beforeBytes), digest: contractDigest(before) },
  after: { revision: after.revision, digest: contractDigest(after) }, plans, reviewed, actualProcessorExecution: "NOT_PERFORMED_BY_THIS_SCRIPT" }
if (values.check) {
  if (contractDigest(recorded) !== contractDigest(migration)) throw new Error("interchange migration record differs from pinned inputs")
  const current = parseStandardProfileRegistry(existing)
  if (current.id !== after.id || current.revision < after.revision || (current.revision === after.revision && contractDigest(current) !== contractDigest(after)) ||
      after.profiles.some(p => !current.profiles.some(q => q.id === p.id && q.version === p.version && q.digest === p.digest)) ||
      after.inputs.some(p => !current.inputs.some(q => p.path === q.path && p.digest === q.digest))) throw new Error("historical interchange registry transition was rewritten")
} else {
  const exists = await lstat(resolve(root, migrationPath)).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error })
  if (exists) throw new Error("existing migration records are immutable; select a new migration filename")
  if (contractDigest(parseStandardProfileRegistry(existing)) !== contractDigest(before)) throw new Error("registry changed since the pinned source commit")
  await writeFile(resolve(root, registryPath), JSON.stringify(after, null, 2) + "\n")
  await writeFile(resolve(root, migrationPath), JSON.stringify(migration, null, 2) + "\n")
}
console.log(JSON.stringify({ mode: values.check ? "HISTORICAL_DECLARATION_MIGRATION_CHECKED" : "DECLARATION_MIGRATION_RECORDED", sourceCommit: commit,
  changed: reviewed.changed, fromRevision: before.revision, toRevision: after.revision, actualExecution: "NOT_PERFORMED", authority: "NOT_GRANTED" }))
