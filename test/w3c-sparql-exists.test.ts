import assert from "node:assert/strict"
import { test } from "node:test"
import { assertExistsCoverage, assertSelectAnswer } from "../scripts/check-w3c-sparql-exists.js"
import type { GraphEngineResult } from "../src/addons/graph-engine-adapter.js"
import { L, N } from "./graph-engine-fixture.js"

test("the EXISTS runner requires all six distinct manifest IDs", () => {
  const base = "http://www.w3.org/2009/sparql/docs/tests/data-sparql11/exists/manifest#"
  const cases = ["exists01", "exists02", "exists03", "exists04", "exists05", "exists-graph-variable"].map(name => ({ id: base + name }))
  assertExistsCoverage([...cases].reverse())
  for (const invalid of [[], cases.slice(1), [...cases.slice(1), cases[1]!], [...cases.slice(1), { id: "urn:other:exists01" }]]) {
    assert.throws(() => assertExistsCoverage(invalid), /exactly once/)
  }
})

const result = (rows: Record<string, ReturnType<typeof N> | ReturnType<typeof L>>[], variables = ["s", "o"]): GraphEngineResult =>
  ({ status: "OK", effect: "NONE", code: "OK", value: { kind: "BINDINGS", variables, rows } })

test("the SELECT oracle ignores row order but preserves multiplicity, bindings and RDF term kinds", () => {
  const expected = { variables: ["s", "o"], rows: [{ s: "urn:a" }, { s: "urn:a" }, { s: "urn:b", o: "urn:c" }] }
  const a = { s: N("urn:a") }, bc = { s: N("urn:b"), o: N("urn:c") }
  assertSelectAnswer(expected, result([bc, a, a], ["o", "s"]))
  for (const wrong of [
    result([a, bc]), result([a, bc, bc]), result([a, a, { s: N("urn:c"), o: N("urn:b") }]),
    result([a, { s: L("urn:a") }, bc]), result([a, { ...a, other: N("urn:a") }, bc]),
  ]) {
    assert.throws(() => assertSelectAnswer(expected, wrong))
  }
})

test("an empty SELECT result still needs successful execution and the expected variables", () => {
  const empty = { variables: ["s"], rows: [] }
  assertSelectAnswer(empty, result([], ["s"]))
  assert.throws(() => assertSelectAnswer(empty, result([], [])))
  assert.throws(() => assertSelectAnswer(empty, result([{}], ["s"])))
  assert.throws(() => assertSelectAnswer(empty, { status: "HOLD", effect: "NONE", code: "HOLD" }))
})
