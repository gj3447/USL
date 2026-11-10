/** Append CP18's registered owner-engine declarations without rewriting the immutable CP09 baseline. */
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
if (values.help) { console.log("usage: record-graph-engine-profile.ts (--source-commit SHA | --check) [--migration research/standard-profiles/NAME.json]"); process.exit(0) }
const migrationPath = values.migration ?? "research/standard-profiles/graph-engine-migration.json"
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
const entries = ["graph-engine-adapter", "graph-engine-model", "graph-engine-rdflib"].map(n => `src/addons/${n}.ts`)
const configuration = ["src/addons/graph-engine-rdflib.py", "scripts/requirements-standards.txt", "scripts/copy-runtime-assets.mjs", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json"]
const runtimePaths: string[] = values.check ? recorded.runtimePaths : [...new Set([...sourceClosure(root, entries), ...configuration])].sort()
if (!Array.isArray(runtimePaths) || runtimePaths.length > 64 || ![...entries, ...configuration, "src/cli-process.ts", "src/bounded-read.ts", "src/process-locks.ts", "src/contract-core.ts", "src/json-data.ts"].every(p => runtimePaths.includes(p)) ||
    runtimePaths.some(p => typeof p !== "string" || p.split("/").some(x => !x || x === "." || x === "..") || (!/^src\/.+\.(?:ts|js)$/u.test(p) && !configuration.includes(p)))) throw new Error("invalid historical runtime source paths")
const evidencePaths = ["docs/GRAPH_ENGINE_ADAPTER.md", "test/graph-engine-adapter.test.ts", "test/graph-engine-rdflib.test.ts", "test/graph-engine-fixture.ts", "test/python-engine-runtime-fixture.ts", "test/cli-package-bin.integration.ts", ".github/workflows/verify.yml"]
const codePins = runtimePaths.map(pin), evidencePins = evidencePaths.map(pin)
if (!values.check) for (const p of [...codePins, ...evidencePins]) if (byteDigest(await readFile(resolve(root, p.path))) !== p.digest) throw new Error("commit runtime/evidence source changes before recording the profile")
const after = { ...structuredClone(before), profiles: [...before.profiles] }, plans = []
const inputSyntax = "usl-graph-engine-request/v1", outputSyntax = "usl-graph-engine-result/v1"
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#", RDFS = "http://www.w3.org/2000/01/rdf-schema#", OWL = "http://www.w3.org/2002/07/owl#", SH = "http://www.w3.org/ns/shacl#"
const shaclTerms = ["NodeShape", "targetNode", "property", "path", "minCount", "severity", "Warning", "Info", "Violation", "ValidationReport", "ValidationResult", "conforms"].map(t => SH + t)
const profiles: { id: string; operations: string[]; entailment: string; terms: string[]; semantics: boolean; scope: string; limit: string }[] = [
  { id: "assessment:rdfs", operations: ["RDFS"], entailment: "RDFLIB_RDFS_CLOSURE_NO_AXIOMS", terms: [RDF + "type", RDFS + "subClassOf"], semantics: true,
    scope: "RDFS_Semantics closure on the explicitly selected graph; subclass/type fixture compared with direct owlrl execution.", limit: "No axiomatic triples or datatype axioms; no complete independent RDFS conformance claim." },
  { id: "assessment:owl", operations: ["OWL_RL"], entailment: "OWLRL_CLOSURE_NO_AXIOMS", terms: [RDF + "type", OWL + "TransitiveProperty"], semantics: true,
    scope: "OWLRL_Semantics closure on the explicitly selected graph; transitive-property fixture compared with direct owlrl execution.", limit: "No unrestricted OWL/DL/EL/QL claim, axiomatic triples, datatype axioms or import fetching." },
  { id: "assessment:shacl", operations: ["VALIDATE"], entailment: "NONE", terms: shaclTerms, semantics: true,
    scope: "Registered pySHACL validation with typed report, result severity and pinned Warning/Info policy; default-graph-only shapes and an explicitly selected data graph.", limit: "No JS, imports or external SERVICE/dataset clauses in SPARQL constraints; full SHACL conformance remains unestablished." },
  { id: "assessment:sparql-query", operations: ["ASK", "SELECT", "CONSTRUCT", "DESCRIBE"], entailment: "NONE", terms: [], semantics: false,
    scope: "Registered RDFLib query execution on an owner-pinned snapshot, preserving lexical literals, unbound variables and scoped blank identities.", limit: "No SERVICE, external FROM, protocol endpoint or complete SPARQL conformance claim." },
  { id: "assessment:sparql-update", operations: ["UPDATE"], entailment: "NONE", terms: [], semantics: false,
    scope: "In-memory update proposal followed by separately authorized owner revision/state CAS and operation-ID verification; explicit UNKNOWN reconciliation.", limit: "No LOAD, remote protocol/Graph Store, automatic retry, durable owner implementation or cross-owner exactly-once guarantee." },
  { id: "assessment:sparql-results", operations: ["ASK", "SELECT", "CONSTRUCT", "DESCRIBE"], entailment: "NONE", terms: [], semantics: false,
    scope: "USL typed BOOLEAN/BINDINGS/GRAPH result contracts, with absent unbound values and explicit term identities; these are the adapter result types.", limit: "This does not implement standard SPARQL Results JSON/XML/CSV/TSV serializers or entailment protocols." },
  { id: "technology:S10", operations: ["VALIDATE"], entailment: "NONE", terms: shaclTerms, semantics: true,
    scope: "The SHACL catalog requirement is delegated to the same explicitly registered pySHACL profile as assessment:shacl.", limit: "Repository fixture comparison is not complete SHACL certification or acceptance of an arbitrary owner runtime." },
]
const sourceRecord = { id: "source:usl-graph-engine-profile:v1", title: "USL registered owner graph-engine selected contract v1",
  path: "docs/GRAPH_ENGINE_ADAPTER.md", sourceCommit: commit, publicationStatus: "LOCAL_CONTRACT", checkedOn: "2026-11-10", access: "LOCAL_SOURCE",
  fact: "Pinned owner snapshot, separate read/write authority, typed RDF query/validation/inference results, conditional update and UNKNOWN reconciliation through a bounded Linux RDFLib process.",
  limit: "Registry selection grants no access and runs no engine. Installed package acceptance, independent standards conformance, real durable owner and non-Linux containment remain separate." }
for (const selected of profiles) {
  const coverageId = selected.id, from = before.active.find(s => s.coverageId === coverageId)!, prior = before.profiles.find(p => p.id === from.profileId && p.version === from.version)!
  const { digest: _, ...base } = prior
  const edition = { sourceId: sourceRecord.id, sourceRecord, sourceDigest: contractDigest(sourceRecord), publicationClass: "LOCAL_CONTRACT", normativeAccess: "LOCAL_SOURCE", normativeBodyDigest: null,
    freshness: "RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION" }
  const routes = selected.operations.map(operation => ({ operation, inputSyntax, outputSyntax }))
  const next = createStandardProfile({ ...base, version: from.version + 1, disposition: "DELEGATED_OWNER_RUNTIME",
    scope: selected.scope + " Operation names correspond to createGraphEngineAdapter.execute request discriminators; syntax names identify the SDK argument/result types.",
    limitation: selected.limit + " Only the pinned Linux RDFLib/pySHACL/owlrl backend is declared. A separately registered owner and runtime engine descriptor must enforce current permissions and budgets; JS callbacks cannot be preempted for synchronous CPU use.",
    editions: [...prior.editions, edition],
    support: { terms: selected.terms, termSemantics: selected.semantics ? "EXPLICIT_PROCESSOR_PROFILE" : "VOCABULARY_OR_PRESERVATION_ONLY",
      syntaxes: [inputSyntax, outputSyntax], operations: selected.operations, routes, entailments: [selected.entailment],
      context: { mode: "NO_CONTEXT_PROCESSOR", remoteLoading: "FORBIDDEN", imports: "NO_AUTO_IMPORTS" } },
    engine: { kind: "REGISTERED_OWNER_ENGINE", id: "urn:usl:graph-engine:rdflib-inline-v1", versionPin: "git:" + commit + ";rdflib=7.6.0;pyshacl=0.40.1;owlrl=7.6.2", sourceCommit: commit, codePins },
    suite: { scope: "REPOSITORY_FIXTURE_ONLY", definitions: ["test/graph-engine-adapter.test.ts", "test/graph-engine-rdflib.test.ts", "test/cli-package-bin.integration.ts"], executionForRegistryVersion: "NOT_RUN", conformance: "NOT_ESTABLISHED_BY_REGISTRY" },
    lossReport: { mode: "LOSSLESS_WITHIN_PROFILE", preserved: ["Returned lexical literal/datatype/language, input blank-node scope and new result scope", "Default versus named graph roles, including valid sentinel IRI and empty named graph preservation", "Validation severity/report and distinct error, conflict, committed and unknown effect outcomes"],
      lost: [], unproven: ["Query projection is the declared operation, not reversible serialization of the original complete dataset", "Full SPARQL/OWL/SHACL/GQL support and external protocols are not established", "Installed package gate timed out; real owner acceptance, OS sandbox isolation and cross-process effect deduplication are not established"], evidencePins },
    budgets: { maxInputBytes: 4 * 1024 * 1024, maxOutputBytes: 8 * 1024 * 1024, maxItems: 20000, maxDurationMs: 30000, basis: "REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT" },
    followup: { owner: "USL_PROFILE_OWNER", packageIds: ["package:CP18", "package:CP19", "package:CP20", "package:CP23"], required: "Complete installed-package/current-source integration, independent conformance and scoped owner acceptance. These declarations neither activate a runtime nor grant dataset/endpoint access." },
  })
  after.profiles.push(next)
  const to = { coverageId, profileId: next.id, version: next.version, profileDigest: next.digest }
  after.active[after.active.findIndex(s => s.coverageId === coverageId)] = to
  plans.push({ schema: "usl-standard-profile-migration/v1", coverageId, from, to, sourcePreservation: "REQUIRED", targetLossReportDigest: contractDigest(next.lossReport) })
}
after.revision++
for (const p of evidencePins) if (!after.inputs.some(q => q.path === p.path && q.digest === p.digest)) after.inputs.push(p)
const reviewed = validateStandardRegistryTransition(before, after, plans)
const migration = { schema: "usl-graph-engine-profile-migration/v1", authority: "SECONDARY_AI", sourceCommit: commit, runtimePaths,
  before: { revision: before.revision, path: registryPath, byteDigest: byteDigest(beforeBytes), digest: contractDigest(before) },
  after: { revision: after.revision, digest: contractDigest(after) }, plans, reviewed, actualProcessorExecution: "NOT_PERFORMED_BY_THIS_SCRIPT" }
if (values.check) {
  if (contractDigest(recorded) !== contractDigest(migration)) throw new Error("graph-engine migration record differs from pinned inputs")
  const current = parseStandardProfileRegistry(existing)
  if (current.id !== after.id || current.revision < after.revision || (current.revision === after.revision && contractDigest(current) !== contractDigest(after)) ||
      after.profiles.some(p => !current.profiles.some(q => q.id === p.id && q.version === p.version && q.digest === p.digest)) ||
      after.inputs.some(p => !current.inputs.some(q => p.path === q.path && p.digest === q.digest))) throw new Error("historical graph-engine registry transition was rewritten")
} else {
  const exists = await lstat(resolve(root, migrationPath)).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error })
  if (exists) throw new Error("existing migration records are immutable; select a new migration filename")
  if (contractDigest(parseStandardProfileRegistry(existing)) !== contractDigest(before)) throw new Error("registry changed since the pinned source commit")
  await writeFile(resolve(root, registryPath), JSON.stringify(after, null, 2) + "\n")
  await writeFile(resolve(root, migrationPath), JSON.stringify(migration, null, 2) + "\n")
}
console.log(JSON.stringify({ mode: values.check ? "HISTORICAL_DECLARATION_MIGRATION_CHECKED" : "DECLARATION_MIGRATION_RECORDED", sourceCommit: commit,
  changed: reviewed.changed, fromRevision: before.revision, toRevision: after.revision, actualExecution: "NOT_PERFORMED", authority: "NOT_GRANTED" }))
