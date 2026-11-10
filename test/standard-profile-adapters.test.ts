/** CI reuses the same authored cases as loop-eval; no extra oracle or CLI dependency. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const Provider = createRequire(fileURLToPath(import.meta.url))("./fixtures/standard-profile-adapters/provider.cjs")
const fixture = JSON.parse(await readFile(new URL("./fixtures/standard-profile-adapters/eval.json", import.meta.url), "utf8")) as {
  tests: { description: string; vars: { input: string }; assert: { type: string; value: string }[] }[]
}
for (const row of fixture.tests) test("CP19: " + row.description, async () => {
  assert.equal(row.assert.length, 1); assert.equal(row.assert[0]!.type, "equals")
  const result = await new Provider().callApi(row.vars.input)
  assert.deepEqual(JSON.parse(result.output), JSON.parse(row.assert[0]!.value))
})
