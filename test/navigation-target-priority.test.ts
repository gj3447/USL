import { test } from "node:test"
import assert from "node:assert/strict"
import { Either } from "effect"
import { compileSource } from "../src/language/compiler.js"
import { compactAgentContext } from "../src/language/compact.js"
import { agentContext, type NavigationQuery } from "../src/language/navigation.js"
import { executeUslOperation, DEFAULT_USL_POLICY } from "../src/application.js"

const compile = (source: string) => Either.getOrThrowWith(compileSource(source), error => error)
const context = (source: string, query: NavigationQuery) => Either.getOrThrowWith(agentContext(compile(source), query), error => error)

const crowded = `usl "0.1"; namespace "target.priority";
resource focus = "https://example.test/focus";
resource target = "https://example.test/target";
resource context = "https://example.test/context";
${Array.from({ length: 3 }, (_, i) => `resource noise${i} = "https://example.test/noise${i}";`).join("\n")}
meaning relates(from: url, to: url, context: url) = "declared relation with preserved context";
${Array.from({ length: 3 }, (_, i) => `link edge_noise${i} = relates(from: focus, to: noise${i}, context: context);`).join("\n")}
link direct = relates(from: focus, to: target, context: context);`

test("opt-in direct target priority reaches a crowded one-hop target without dropping n-ary roles", () => {
  const defaultResult = context(crowded, { focus: "focus", target: "target", maxLinks: 1 })
  assert.equal(defaultResult.target?.status, "NOT_FOUND_WITHIN_LIMITS")
  assert.equal(defaultResult.links[0]?.name, "edge_noise0")

  const prioritized = context(crowded, { focus: "focus", target: "target", targetPriority: "DIRECT_TARGET_FIRST", maxLinks: 1 })
  assert.equal(prioritized.target?.status, "FOUND")
  assert.equal(prioritized.target?.path?.steps[0]?.link, "direct")
  assert.deepEqual(prioritized.links[0]?.participants.map(participant => [participant.role, participant.resource]), [
    ["from", "focus"], ["to", "target"], ["context", "context"],
  ])
  assert.ok(prioritized.resources.some(resource => resource.name === "context" && resource.distance === 1))
  assert.equal(prioritized.interpretation.semanticTruth, "NOT_EVALUATED")

  const tooSmall = context(crowded, { focus: "focus", target: "target", targetPriority: "DIRECT_TARGET_FIRST", maxResources: 2 })
  assert.equal(tooSmall.target?.status, "NOT_FOUND_WITHIN_LIMITS")
  assert.equal(tooSmall.links.length, 0)
  assert.equal(tooSmall.resources.length, 1)
  assert.ok(tooSmall.coverage.limitsReached.includes("maxResources"))
})

test("priority respects routes, visits, zero-hop, malformed input, and default output", () => {
  const blocked = context(crowded, { focus: "focus", target: "target", targetPriority: "DIRECT_TARGET_FIRST", maxLinks: 1,
    routes: [{ meaning: "relates", enter: "from", exit: "context" }] })
  assert.equal(blocked.target?.status, "NOT_FOUND_WITHIN_LIMITS")
  assert.equal(blocked.links[0]?.name, "edge_noise0")

  const visits = context(crowded, { focus: "focus", target: "target", targetPriority: "DIRECT_TARGET_FIRST", maxVisits: 1 })
  assert.equal(visits.target?.status, "FOUND")
  assert.equal(visits.coverage.visits, 1)
  const zero = context(crowded, { focus: "focus", target: "focus", targetPriority: "DIRECT_TARGET_FIRST", maxHops: 0 })
  assert.equal(zero.target?.status, "FOUND")
  assert.deepEqual(zero.target?.path?.steps, [])

  const plan = compile(crowded)
  const ordinary: NavigationQuery = { focus: "focus", target: "target", maxLinks: 1 }
  assert.deepEqual(Either.getOrThrow(agentContext(plan, ordinary)), Either.getOrThrow(agentContext(plan, { ...ordinary })))
  for (const query of [
    { focus: "focus", targetPriority: "DIRECT_TARGET_FIRST" },
    { focus: "focus", target: "target", targetPriority: "unknown" },
  ] as unknown as NavigationQuery[]) assert.ok(Either.isLeft(agentContext(plan, query)))
})

test("compact delivery propagates the selected witness without asserting retrieval efficacy", () => {
  const result = Either.getOrThrow(compactAgentContext(compile(crowded), { focus: "focus", target: "target", targetPriority: "DIRECT_TARGET_FIRST", maxLinks: 1 }))
  const wire = JSON.parse(result.text)
  assert.equal(wire.target.status, "FOUND")
  assert.equal(wire.links.find((link: { name: string }) => link.name === "direct").participants.length, 3)
})

test("shared application accepts priority and rejects malformed priority before reading a registered source", async () => {
  const query = { focus: "focus", target: "target", targetPriority: "DIRECT_TARGET_FIRST" as const, maxLinks: 1 }
  assert.deepEqual(await executeUslOperation("context", { source: crowded, query }), context(crowded, query))
  let reads = 0
  await assert.rejects(executeUslOperation("context", { program: "fixture", query: { focus: "focus", targetPriority: "DIRECT_TARGET_FIRST" } }, {
    ...DEFAULT_USL_POLICY, getProgram: async () => { reads++; return { source: crowded, plan: compile(crowded) } },
  }), /targetPriority/)
  assert.equal(reads, 0)
})
