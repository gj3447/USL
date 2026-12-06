import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { GraphEngineResult } from "../src/addons/graph-engine-adapter.js"
import { createGraphEngineAdapter } from "../src/addons/graph-engine-adapter.js"
import { createRdfLibGraphEngine } from "../src/addons/graph-engine-rdflib.js"
import { D, N, Q, data, memoryOwner, request } from "../test/graph-engine-fixture.js"
import { holdPythonEngineRuntime } from "../test/python-engine-runtime-fixture.js"

type SelectCase = {
  id: string
  query: string
  quads: [string, string, string, string | null][]
  variables: string[]
  rows: Record<string, string>[]
}

// None of these SELECT queries has ORDER BY. Compare bags, retaining duplicates and unbound variables.
function rowKeys(rows: Record<string, string>[], variables: string[]) {
  return rows.map(row => JSON.stringify(variables.map(key => row[key] ?? null))).sort()
}

const manifest = "http://www.w3.org/2009/sparql/docs/tests/data-sparql11/exists/manifest#"
const names = ["exists01", "exists02", "exists03", "exists04", "exists05", "exists-graph-variable"]
export function assertExistsCoverage(corpus: Pick<SelectCase, "id">[]) {
  assert.deepEqual(corpus.map(item => item.id).sort(), names.map(name => manifest + name).sort(),
    "expected each of the six pinned W3C EXISTS cases exactly once")
}

export function assertSelectAnswer(item: Pick<SelectCase, "variables" | "rows">, result: GraphEngineResult) {
  assert.equal(result.status, "OK", result.code)
  assert(result.value?.kind === "BINDINGS", "expected SELECT bindings")
  const variables = [...item.variables].sort()
  assert.deepEqual([...result.value.variables].sort(), variables)
  const actual = result.value.rows.map(row => Object.fromEntries(Object.entries(row).map(([key, term]) => {
    assert(variables.includes(key), `undeclared result variable: ${key}`)
    assert.equal(term.termType, "NamedNode", key)
    return [key, term.value]
  })))
  assert.deepEqual(rowKeys(actual, variables), rowKeys(item.rows, variables))
  return actual.length
}

async function main(location: string) {
  const runtime = await holdPythonEngineRuntime()
  try {
    const reader = fileURLToPath(new URL("./read-w3c-sparql-exists.py", import.meta.url))
    const corpus: SelectCase[] = JSON.parse(execFileSync(runtime.executable, ["-B", reader, location], { encoding: "utf8" }))
    assertExistsCoverage(corpus)
    const engine = await createRdfLibGraphEngine({ pythonExecutable: runtime.executable })
    for (const item of corpus) {
      try {
        const owner = memoryOwner(data(item.quads.map(([s, p, o, graph]) => Q(N(s), p, N(o), graph === null ? D : N(graph)))))
        const adapter = createGraphEngineAdapter(engine, owner.owner)
        const result = await adapter.execute(request(engine, owner, item.id, "SELECT", { query: item.query }))
        const count = assertSelectAnswer(item, result)
        console.log(`PASS ${item.id} (${count} rows)`)
      } catch (error) {
        process.exitCode = 1
        console.error("FAIL", item.id, error)
      }
    }
  } finally {
    await runtime.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [location] = process.argv.slice(2)
  if (process.argv.length !== 3 || !location) throw new Error("usage: check-w3c-sparql-exists.ts --fetch | CORPUS_DIRECTORY")
  await main(location)
}
