import assert from "node:assert/strict"
import { test } from "node:test"
import { access } from "node:fs/promises"
import { checkRemediationResearch, contextRemediationDemo, evidenceNamespace as n, loadRemediationResearch } from "../scripts/context-remediation.js"

test("research graph resolves each limitation to attributed primary sources, implementation and a negative test", async () => {
  const { graph, profile } = loadRemediationResearch()
  const result = checkRemediationResearch(graph, profile)
  assert.equal(result.competencies.length, 4)
  assert.equal(result.sources, 10)
  for (const node of graph.resources) if (node.types.some(t => [n + "Artifact", n + "AcceptanceCase"].includes(t))) {
    assert.equal(typeof node.metadata?.path, "string")
    await access(new URL("../" + node.metadata?.path, import.meta.url))
  }
})

test("research graph rejects reversed roles, missing sources, authority promotion and efficacy inflation", () => {
  const { graph, profile } = loadRemediationResearch()
  const mutations = [
    (g: typeof graph) => { g.links.find(l => l.meaning === n + "addresses")!.participants.reverse(); const l = g.links.find(l => l.meaning === n + "addresses")!; [l.participants[0]!.resource, l.participants[1]!.resource] = [l.participants[1]!.resource, l.participants[0]!.resource] },
    (g: typeof graph) => { g.links = g.links.filter(l => !(l.meaning === n + "informs" && l.participants.some(p => p.resource === n + "source:shacl"))) },
    (g: typeof graph) => { g.resources.find(r => r.id === n + "claim:roles")!.metadata!.authorityClass = "USER_PRIMARY" },
    (g: typeof graph) => { g.resources.find(r => r.id === n + "solution:target")!.metadata!.modelEfficacy = "PROVEN" },
  ]
  for (const mutate of mutations) { const copy = structuredClone(graph); mutate(copy); assert.throws(() => checkRemediationResearch(copy, profile)) }
})

test("public SDK workflow rejects typed-role errors, retains properties, reaches a crowded target and restores cached context", () => {
  const result = contextRemediationDemo()
  assert.equal(result.status, "PASS")
  assert.equal(result.baselineTarget, "NOT_FOUND_WITHIN_LIMITS")
  assert.equal(result.priorityTarget, "FOUND")
  assert.equal(result.changedEpoch, "NEED_FULL")
  assert.equal(result.fullFallback, "READY")
  assert.equal(result.semanticTruth, "NOT_EVALUATED")
})
