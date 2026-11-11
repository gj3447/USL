/** CP20: per-item verdicts for the 74 coverage records from evidence actually executed here. Declares no conformance. */
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { pathToFileURL } from "node:url"

export type FileRun = { path: string; exit: number | null; tests: number; pass: number; fail: number; skipped: number; cancelled: number; todo: number }
export type ControlCase = { id: string; control: string; status: string }
export type Evidence =
  | { kind: "TEST_FILE"; ref: string; status: "PASS" | "FAIL" | "INCOMPLETE" | "NOT_RUN"; tests: number; pass: number }
  | { kind: "CONTROL" | "CONTROL_CASE"; ref: string; status: "PASS" | "FAIL" | "NOT_RUN"; cases: number }
  | { kind: "FIXTURE_DATA"; ref: string; status: "PRESENT" | "MISSING"; digest: string | null }
  | { kind: "UNIMPLEMENTED_CHECK"; ref: string; status: "NOT_RUN" }
export type Verdict = "BOUNDED_LOCAL_EVIDENCE_PASS" | "DELEGATED_FIXTURE_EVIDENCE_PASS" | "FAIL" | "HOLD" | "NOT_SUPPORTED" | "NOT_ESTABLISHED"
type Profile = { id: string; version: number; coverageId: string; kind: string; title: string; disposition: string; limitation: string; digest: string
  suite: { definitions: string[] }; lossReport: { mode: string } }

export function fileStatus(run: FileRun | undefined): "PASS" | "FAIL" | "INCOMPLETE" | "NOT_RUN" {
  if (!run) return "NOT_RUN"
  if (run.fail > 0 || run.cancelled > 0 || (run.exit !== 0 && run.tests > 0 && run.pass < run.tests)) return "FAIL"
  // A clean exit with nothing executed, or with skipped/todo cases, is not a pass.
  if (run.exit !== 0 || run.tests < 1 || run.pass !== run.tests || run.skipped > 0 || run.todo > 0) return "INCOMPLETE"
  return "PASS"
}
export function evidenceFor(definition: string, runs: readonly FileRun[], cases: readonly ControlCase[] | null, fixture: (path: string) => string | null): Evidence {
  if (/^test\/.+\.(?:test|integration)\.ts$/u.test(definition)) { const run = runs.find(r => r.path === definition); return { kind: "TEST_FILE", ref: definition, status: fileStatus(run), tests: run?.tests ?? 0, pass: run?.pass ?? 0 } }
  if (/^(?:research|test)\/.+\.json$/u.test(definition)) { const digest = fixture(definition); return { kind: "FIXTURE_DATA", ref: definition, status: digest ? "PRESENT" : "MISSING", digest } }
  if (definition.startsWith("check:")) return { kind: "UNIMPLEMENTED_CHECK", ref: definition, status: "NOT_RUN" }
  const control = /^C[0-9]{2}$/u.test(definition), selected = (cases ?? []).filter(c => control ? c.control === definition : c.id === definition)
  const status = !cases || selected.length === 0 ? "NOT_RUN" : selected.every(c => c.status === "PASS") ? "PASS" : "FAIL"
  return { kind: control ? "CONTROL" : "CONTROL_CASE", ref: definition, status, cases: selected.length }
}
/** Unsupported items never pass; a supported item needs executed, fully passing evidence and no missing piece. */
export function judge(disposition: string, evidence: readonly Evidence[]): Verdict {
  if (disposition === "UNSUPPORTED") return "NOT_SUPPORTED"
  if (disposition === "RESEARCH_REQUIRED") return "NOT_ESTABLISHED"
  if (evidence.some(e => e.status === "FAIL")) return "FAIL"
  const executed = evidence.filter(e => e.kind === "TEST_FILE" || e.kind === "CONTROL" || e.kind === "CONTROL_CASE")
  if (executed.length === 0 || evidence.some(e => e.status === "NOT_RUN" || e.status === "INCOMPLETE" || e.status === "MISSING")) return "HOLD"
  return disposition === "IMPLEMENTED_BOUNDED" ? "BOUNDED_LOCAL_EVIDENCE_PASS" : disposition.startsWith("DELEGATED") ? "DELEGATED_FIXTURE_EVIDENCE_PASS" : "HOLD"
}
export function parseTap(path: string, exit: number | null, tap: string): FileRun {
  const n = (key: string) => { const m = [...tap.matchAll(new RegExp(`^# ${key} (\\d+)$`, "gmu"))]; return m.length === 1 ? Number(m[0]![1]) : 0 }
  return { path, exit, tests: n("tests"), pass: n("pass"), fail: n("fail"), skipped: n("skipped"), cancelled: n("cancelled"), todo: n("todo") }
}
const sha = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex")
export function items(profiles: readonly Profile[], runs: readonly FileRun[], cases: readonly ControlCase[] | null, fixture: (path: string) => string | null) {
  return profiles.map(p => {
    const evidence = p.suite.definitions.map(d => evidenceFor(d, runs, cases, fixture)), verdict = judge(p.disposition, evidence)
    return { coverageId: p.coverageId, kind: p.kind, title: p.title, profileId: p.id, version: p.version, profileDigest: p.digest, disposition: p.disposition, verdict,
      independentConformance: "NOT_ESTABLISHED" as const, lossMode: p.lossReport.mode, evidence,
      ...(verdict === "NOT_SUPPORTED" || verdict === "NOT_ESTABLISHED" || verdict === "HOLD" ? { reason: p.limitation } : {}) }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(import.meta.dirname, ".."), out = "research/completion-execution/standard-profiles.json", registryPath = "research/standard-profiles/registry.json"
  const { values } = parseArgs({ options: { check: { type: "boolean" }, help: { type: "boolean" } }, allowPositionals: false })
  if (values.help) { console.log("usage: validate-standard-profiles.ts [--check]\n  default: run the registry's suite files and record verdicts; --check: recompute verdicts from the record without running tests"); process.exit(0) }
  const read = (p: string) => readFileSync(resolve(root, p)), registryBytes = read(registryPath), registry = JSON.parse(registryBytes.toString("utf8"))
  const profiles: Profile[] = registry.active.map((a: { profileId: string; version: number }) => registry.profiles.find((p: Profile) => p.id === a.profileId && p.version === a.version))
  if (profiles.length !== 74 || profiles.some(p => !p) || new Set(profiles.map(p => p.coverageId)).size !== 74) throw new Error("registry does not select exactly 74 coverage records")
  const fixture = (p: string) => existsSync(resolve(root, p)) ? sha(read(p)) : null
  if (values.check) {
    const recorded = JSON.parse(read(out).toString("utf8"))
    if (recorded.registry.byteDigest !== sha(registryBytes)) throw new Error("registry changed after the recorded run; rerun the validator")
    const again = items(profiles, recorded.files, recorded.controls.cases, p => recorded.items.flatMap((i: { evidence: Evidence[] }) => i.evidence).find((e: Evidence) => e.kind === "FIXTURE_DATA" && e.ref === p)?.digest ?? null)
    if (JSON.stringify(again) !== JSON.stringify(recorded.items)) throw new Error("recorded verdicts do not follow from the recorded evidence")
    for (const e of again.flatMap(i => i.evidence)) if (e.kind === "FIXTURE_DATA" && e.digest !== fixture(e.ref)) throw new Error("fixture changed after the recorded run: " + e.ref)
    console.log(JSON.stringify({ mode: "RECORD_CHECKED_NO_TESTS_RUN", items: again.length, totals: recorded.totals, sourceCommit: recorded.sourceCommit })); process.exit(0)
  }
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim()
  const dirty = git("status", "--porcelain").split("\n").filter(l => l && !l.endsWith(out))
  if (dirty.length) throw new Error("commit source changes before recording verdicts: " + dirty.slice(0, 5).join("; "))
  const files = [...new Set(profiles.flatMap(p => p.suite.definitions).filter(d => /^test\/.+\.(?:test|integration)\.ts$/u.test(d)))].sort()
  const runs = files.map(path => {
    const r = spawnSync(process.execPath, ["--max-old-space-size=1024", "--import", "tsx", "--test", "--test-concurrency=1", "--test-reporter=tap", path],
      { cwd: root, encoding: "utf8", timeout: 600000, maxBuffer: 32 * 1024 * 1024 })
    return parseTap(path, r.status, r.stdout ?? "")
  })
  // Control cases count only when the engineering receipt still matches current sources.
  const current = spawnSync(process.execPath, ["--import", "tsx", "scripts/build-engineering-review.ts", "--check"], { cwd: root, encoding: "utf8", timeout: 120000 }).status === 0
  const receipt = JSON.parse(read("research/engineering/receipt.json").toString("utf8"))
  const cases: ControlCase[] | null = current ? receipt.checks.map((c: ControlCase) => ({ id: c.id, control: c.control, status: c.status })) : null
  const result = items(profiles, runs, cases, fixture), totals: Record<string, number> = {}
  for (const i of result) totals[i.verdict] = (totals[i.verdict] ?? 0) + 1
  const record = { schema: "usl-standard-profile-verdicts/v1", authority: "SECONDARY_AI", sourceCommit: git("rev-parse", "HEAD"), recordedAt: new Date().toISOString(),
    environment: { node: process.version, platform: process.platform, arch: process.arch },
    registry: { path: registryPath, revision: registry.revision, byteDigest: sha(registryBytes) },
    claim: "LOCAL_EXECUTION_OF_REPOSITORY_SUITES_ONLY", independentConformance: "NOT_ESTABLISHED_FOR_ANY_ITEM",
    files: runs, controls: { receiptCurrent: current, receiptDigest: current ? receipt.receiptDigest : null, cases: cases }, totals, items: result }
  writeFileSync(resolve(root, out), JSON.stringify(record, null, 1) + "\n")
  console.log(JSON.stringify({ mode: "EXECUTED_AND_RECORDED", items: result.length, totals, files: runs.map(r => [r.path, fileStatus(r), r.pass + "/" + r.tests]) }))
}
