/** CP20-2: the verdict rules must reject known-wrong evidence; the committed record must follow from its own evidence. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { evidenceFor, fileStatus, judge, parseTap, type Evidence, type FileRun } from "../scripts/validate-standard-profiles.js"

const run = (over: Partial<FileRun> = {}): FileRun => ({ path: "test/x.test.ts", exit: 0, tests: 3, pass: 3, fail: 0, skipped: 0, cancelled: 0, todo: 0, ...over })
const passFile: Evidence = { kind: "TEST_FILE", ref: "test/x.test.ts", status: "PASS", tests: 3, pass: 3 }

test("CP20: failed, skipped, cancelled, empty and crashed runs are never a pass", () => {
  assert.equal(fileStatus(run()), "PASS")
  assert.equal(fileStatus(run({ pass: 2, fail: 1, exit: 1 })), "FAIL")
  assert.equal(fileStatus(run({ pass: 2, cancelled: 1, exit: 1 })), "FAIL")
  assert.equal(fileStatus(run({ pass: 2, skipped: 1 })), "INCOMPLETE")
  assert.equal(fileStatus(run({ pass: 2, todo: 1 })), "INCOMPLETE")
  assert.equal(fileStatus(run({ tests: 0, pass: 0 })), "INCOMPLETE")
  assert.equal(fileStatus(run({ exit: null })), "INCOMPLETE")
  assert.equal(fileStatus(undefined), "NOT_RUN")
  const tap = "ok 1 - a\nnot ok 2 - b\n# tests 2\n# pass 1\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n"
  assert.equal(fileStatus(parseTap("test/x.test.ts", 1, tap)), "FAIL")
  assert.equal(fileStatus(parseTap("test/x.test.ts", 0, "garbage without a summary")), "INCOMPLETE")
  assert.equal(fileStatus(parseTap("test/x.test.ts", 0, "# tests 2\n# tests 2\n# pass 2\n")), "INCOMPLETE")
})

test("CP20: verdicts follow disposition and complete evidence; exclusion never raises the supported count", () => {
  assert.equal(judge("IMPLEMENTED_BOUNDED", [passFile]), "BOUNDED_LOCAL_EVIDENCE_PASS")
  assert.equal(judge("DELEGATED_OWNER_RUNTIME", [passFile]), "DELEGATED_FIXTURE_EVIDENCE_PASS")
  assert.equal(judge("UNSUPPORTED", [passFile]), "NOT_SUPPORTED")
  assert.equal(judge("RESEARCH_REQUIRED", [passFile]), "NOT_ESTABLISHED")
  assert.equal(judge("IMPLEMENTED_BOUNDED", []), "HOLD")
  assert.equal(judge("IMPLEMENTED_BOUNDED", [{ kind: "FIXTURE_DATA", ref: "research/x.json", status: "PRESENT", digest: "sha256:0" }]), "HOLD")
  assert.equal(judge("IMPLEMENTED_BOUNDED", [passFile, { kind: "UNIMPLEMENTED_CHECK", ref: "check:x", status: "NOT_RUN" }]), "HOLD")
  assert.equal(judge("IMPLEMENTED_BOUNDED", [passFile, { kind: "FIXTURE_DATA", ref: "research/x.json", status: "MISSING", digest: null }]), "HOLD")
  assert.equal(judge("IMPLEMENTED_BOUNDED", [passFile, { ...passFile, status: "INCOMPLETE" }]), "HOLD")
  assert.equal(judge("IMPLEMENTED_BOUNDED", [passFile, { kind: "CONTROL", ref: "C01", status: "FAIL", cases: 2 }]), "FAIL")
  assert.equal(judge("SOMETHING_NEW", [passFile]), "HOLD")
})

test("CP20: control evidence needs a current receipt and at least one matching case", () => {
  const cases = [{ id: "role-type", control: "C01", status: "PASS" }, { id: "other", control: "C01", status: "FAIL" }]
  assert.equal(evidenceFor("C01", [], cases, () => null).status, "FAIL")
  assert.equal(evidenceFor("role-type", [], cases, () => null).status, "PASS")
  assert.equal(evidenceFor("C02", [], cases, () => null).status, "NOT_RUN")
  assert.equal(evidenceFor("C01", [], null, () => null).status, "NOT_RUN")
  assert.equal(evidenceFor("check:gql", [], cases, () => null).kind, "UNIMPLEMENTED_CHECK")
  assert.equal(evidenceFor("test/x.test.ts", [], cases, () => null).status, "NOT_RUN")
  assert.equal(evidenceFor("research/x/corpus.json", [], cases, () => null).status, "MISSING")
})

test("CP20: the committed 74-item record follows from its own evidence and claims no conformance", { skip: !existsSync(new URL("../research/completion-execution/standard-profiles.json", import.meta.url)) }, () => {
  const checked = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/validate-standard-profiles.ts", "--check"], { encoding: "utf8", timeout: 60000 }))
  assert.equal(checked.mode, "RECORD_CHECKED_NO_TESTS_RUN"); assert.equal(checked.items, 74)
  const record = JSON.parse(readFileSync(new URL("../research/completion-execution/standard-profiles.json", import.meta.url), "utf8"))
  assert.equal(record.items.length, 74); assert.equal(new Set(record.items.map((i: { coverageId: string }) => i.coverageId)).size, 74)
  assert.equal(Object.values(record.totals as Record<string, number>).reduce((a, b) => a + b, 0), 74)
  for (const i of record.items) {
    assert.equal(i.independentConformance, "NOT_ESTABLISHED")
    if (i.disposition === "UNSUPPORTED" || i.disposition === "RESEARCH_REQUIRED") { assert.ok(["NOT_SUPPORTED", "NOT_ESTABLISHED"].includes(i.verdict)); assert.ok(i.reason) }
    if (i.verdict.endsWith("_PASS")) assert.ok(i.evidence.some((e: Evidence) => e.status === "PASS"))
  }
})
