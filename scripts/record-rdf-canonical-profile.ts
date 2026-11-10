/** Append CP11's canonical dataset digest declarations without rewriting the immutable CP09 baseline. */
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
if (values.help) { console.log("usage: record-rdf-canonical-profile.ts (--source-commit SHA | --check) [--migration research/standard-profiles/NAME.json]"); process.exit(0) }
const migrationPath = values.migration ?? "research/standard-profiles/rdf-canonical-migration.json"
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
const entries = ["rdf-canonical-digest", "rdf-canonical-model", "rdf-canonical-order", "rdf-canonical-process", "rdf-canonical-worker", "standard-interchange", "standard-interchange-model", "standard-interchange-process", "standard-interchange-worker"].map(n => `src/addons/${n}.ts`)
const configuration = ["package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json"]
const runtimePaths: string[] = values.check ? recorded.runtimePaths : [...new Set([...sourceClosure(root, entries), ...configuration])].sort()
if (!Array.isArray(runtimePaths) || runtimePaths.length > 64 || ![...entries, ...configuration, "src/cli-process.ts", "src/process-locks.ts", "src/contract-core.ts", "src/json-data.ts"].every(p => runtimePaths.includes(p)) ||
    runtimePaths.some(p => typeof p !== "string" || p.split("/").some(x => !x || x === "." || x === "..") || (!/^src\/.+\.(?:ts|js)$/u.test(p) && !configuration.includes(p)))) throw new Error("invalid historical runtime source paths")
const corpusPath = "research/rdf-canonicalization/corpus.json"
const corpus = JSON.parse(blob(corpusPath).toString("utf8")) as { sources: { path: string; sha256: string }[] }
if (!Array.isArray(corpus.sources) || corpus.sources.length !== 152) throw new Error("invalid selected corpus")
const manifestPath = "research/rdf-canonicalization/fixtures/tests/manifest.jsonld"
const manifest = JSON.parse(blob(manifestPath).toString("utf8")) as { entries: { action: string; result?: string }[] }
if (!Array.isArray(manifest.entries) || manifest.entries.length !== 86) throw new Error("official manifest coverage changed")
const required = new Set(["LICENSE.md", "tests/manifest.jsonld", ...manifest.entries.flatMap(e => ["tests/" + e.action, ...(e.result ? ["tests/" + e.result] : [])])])
if (required.size !== corpus.sources.length || new Set(corpus.sources.map(s => s.path)).size !== corpus.sources.length ||
    corpus.sources.some(s => !required.has(s.path))) throw new Error("corpus pins do not cover every official input/result")
const fixtures = corpus.sources.map(s => {
  if (typeof s.path !== "string" || !/^[A-Za-z0-9_.\/-]+$/.test(s.path) || s.path.split("/").some(p => !p || p === "." || p === "..")) throw new Error("unsafe corpus path")
  const path = "research/rdf-canonicalization/fixtures/" + s.path
  if (pin(path).digest !== "sha256:" + s.sha256) throw new Error("pinned corpus bytes changed")
  return { path, digest: "sha256:" + s.sha256 }
})
// The corpus digest transitively pins all 152 files; direct evidence pin arrays
// remain within the registry's size limit, and every referenced Git blob is checked.
const evidencePaths = ["docs/RDF_CANONICAL_DIGEST.md", "test/rdf-canonical-digest.test.ts", "test/cli-package-bin.integration.ts", corpusPath,
  "research/rdf-canonicalization/fixtures/tests/manifest.jsonld", "research/rdf-canonicalization/fixtures/LICENSE.md", "licenses/rdf-canonize-BSD-3-Clause.txt"]
const codePins = runtimePaths.map(pin), evidencePins = evidencePaths.map(pin)
if (!values.check) for (const p of [...codePins, ...evidencePins, ...fixtures]) if (byteDigest(await readFile(resolve(root, p.path))) !== p.digest) throw new Error("commit runtime/evidence source changes before recording the profile")
const after = { ...structuredClone(before), profiles: [...before.profiles] }, plans = []
const resultSyntax = "usl-rdf-canonical-result/v1"
const routes = [
  { operation: "canonicalize.nquads", inputSyntax: "application/n-quads;profile=usl-rdfc-preserve-language/v1", outputSyntax: resultSyntax },
  { operation: "canonicalize.dataset", inputSyntax: "usl-rdf-dataset/v1", outputSyntax: resultSyntax },
  { operation: "canonicalize.jsonld", inputSyntax: "application/ld+json;profile=usl-jsonld11/v1", outputSyntax: resultSyntax },
]
const sourceRecord = { id: "source:usl-rdf-canonical-profile:v1", title: "USL RDFC dataset digest selected contract v1",
  path: "docs/RDF_CANONICAL_DIGEST.md", sourceCommit: commit, publicationStatus: "LOCAL_CONTRACT", checkedOn: "2026-11-10",
  access: "LOCAL_SOURCE", fact: "RDFC-1.0 canonical N-Quads and issued maps; distinct raw/contract/dataset digests, pinned JSON-LD contexts, Unicode code-point ordering and bounded isolated execution.",
  limit: "Dataset representation only; no OWL/RDFS inference, resource identity, signature validation, access grant or host-wide RSS guarantee." }
for (const coverageId of ["assessment:rdfc", "technology:S39"]) {
  const from = before.active.find(s => s.coverageId === coverageId)!, prior = before.profiles.find(p => p.id === from.profileId && p.version === from.version)!
  const { digest: _, ...base } = prior
  const edition = { sourceId: sourceRecord.id, sourceRecord, sourceDigest: contractDigest(sourceRecord), publicationClass: "LOCAL_CONTRACT", normativeAccess: "LOCAL_SOURCE", normativeBodyDigest: null,
    freshness: "RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION" }
  const next = createStandardProfile({ ...base, version: from.version + 1, disposition: "IMPLEMENTED_BOUNDED",
    scope: "createRdfCanonicalizer.canonicalize for direct N-Quads, scoped CP10 datasets and pinned JSON-LD input. Operation names are declaration aliases for the format discriminator. The result separates raw UTF-8, unchanged USL contractDigest and canonical dataset digest, with the issued blank-node map.",
    limitation: "RDFC-1.0 only, internal SHA256/SHA384 and external SHA256; no deprecated algorithm alias, RDF-star/1.2, empty named graph loss, framing, entailment, resource identity or permission grant. Language representation follows the declared input processor. Source text is capped at 2MiB, request envelope 4MiB, 10000 blank nodes, 100000 deep iterations and 128..256MiB old generation per child isolate; host RSS is separate.",
    editions: [...prior.editions, edition],
    support: { terms: ["type", "langString", "JSON", "first", "rest", "nil"].map(t => "http://www.w3.org/1999/02/22-rdf-syntax-ns#" + t),
      termSemantics: "VOCABULARY_OR_PRESERVATION_ONLY", syntaxes: [...new Set(routes.flatMap(r => [r.inputSyntax, r.outputSyntax]))].sort(),
      operations: routes.map(r => r.operation), routes, entailments: ["NONE"],
      context: { mode: "PINNED_CONTEXT_PROCESSOR", remoteLoading: "FORBIDDEN", imports: "PINNED_CONTEXT_ONLY", operations: ["canonicalize.jsonld"] } },
    engine: { kind: "USL_NATIVE", id: "urn:usl:rdf-canonical-digest:v1", versionPin: "git:" + commit + ";rdf-canonize=5.0.0+usl-codepoint-order-v1", sourceCommit: commit, codePins },
    suite: { scope: "REPOSITORY_FIXTURE_ONLY", definitions: ["test/rdf-canonical-digest.test.ts", "test/cli-package-bin.integration.ts", corpusPath], executionForRegistryVersion: "NOT_RUN", conformance: "NOT_ESTABLISHED_BY_REGISTRY" },
    lossReport: { mode: "LOSSLESS_WITHIN_PROFILE", preserved: ["Accepted RDF dataset quads and literal lexical forms; blank-node isomorphism with an explicit issued-identifier map", "Separate exact source-byte and input-contract digests; context policy pin and original blank scopes", "All 86 pinned official corpus cases, including high-complexity positives, map tests, SHA384 variation and negative clique, plus Unicode ordering counterexamples"],
      lost: [], unproven: ["Original serialization/layout is not reconstructed; callers retain source bytes separately", "Dataset equality is not OWL/RDFS semantic equality, real-world resource identity or owner authority", "Entire standards conformance, host RSS quota and untested OS containment; a registry declaration does not execute its suite"], evidencePins },
    budgets: { maxInputBytes: 4 * 1024 * 1024, maxOutputBytes: 8 * 1024 * 1024, maxItems: 20000, maxDurationMs: 30000, basis: "REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT" },
    followup: { owner: "USL_PROFILE_OWNER", packageIds: ["package:CP18", "package:CP19", "package:CP20", "package:CP23"],
      required: "Owner engine/extended profiles, independent integrated conformance and release evidence remain separate. These source pins do not attest to an arbitrary installed binary or grant access." },
  })
  after.profiles.push(next)
  const to = { coverageId, profileId: next.id, version: next.version, profileDigest: next.digest }
  after.active[after.active.findIndex(s => s.coverageId === coverageId)] = to
  plans.push({ schema: "usl-standard-profile-migration/v1", coverageId, from, to, sourcePreservation: "REQUIRED", targetLossReportDigest: contractDigest(next.lossReport) })
}
after.revision++
for (const p of evidencePins) if (!after.inputs.some(q => q.path === p.path && q.digest === p.digest)) after.inputs.push(p)
const reviewed = validateStandardRegistryTransition(before, after, plans)
const migration = { schema: "usl-rdf-canonical-profile-migration/v1", authority: "SECONDARY_AI", sourceCommit: commit, runtimePaths,
  before: { revision: before.revision, path: registryPath, byteDigest: byteDigest(beforeBytes), digest: contractDigest(before) },
  after: { revision: after.revision, digest: contractDigest(after) }, plans, reviewed, actualProcessorExecution: "NOT_PERFORMED_BY_THIS_SCRIPT" }
if (values.check) {
  if (contractDigest(recorded) !== contractDigest(migration)) throw new Error("canonical migration record differs from pinned inputs")
  const current = parseStandardProfileRegistry(existing)
  if (current.id !== after.id || current.revision < after.revision || (current.revision === after.revision && contractDigest(current) !== contractDigest(after)) ||
      after.profiles.some(p => !current.profiles.some(q => q.id === p.id && q.version === p.version && q.digest === p.digest)) ||
      after.inputs.some(p => !current.inputs.some(q => p.path === q.path && p.digest === q.digest))) throw new Error("historical canonical registry transition was rewritten")
} else {
  const exists = await lstat(resolve(root, migrationPath)).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error })
  if (exists) throw new Error("existing migration records are immutable; select a new migration filename")
  if (contractDigest(parseStandardProfileRegistry(existing)) !== contractDigest(before)) throw new Error("registry changed since the pinned source commit")
  await writeFile(resolve(root, registryPath), JSON.stringify(after, null, 2) + "\n")
  await writeFile(resolve(root, migrationPath), JSON.stringify(migration, null, 2) + "\n")
}
console.log(JSON.stringify({ mode: values.check ? "HISTORICAL_DECLARATION_MIGRATION_CHECKED" : "DECLARATION_MIGRATION_RECORDED", sourceCommit: commit,
  changed: reviewed.changed, fromRevision: before.revision, toRevision: after.revision, actualExecution: "NOT_PERFORMED", authority: "NOT_GRANTED" }))
