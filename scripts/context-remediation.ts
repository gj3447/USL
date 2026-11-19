/** Local evidence graph and reproducible SDK workflow. No remote reads or model calls. */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"
import { Either } from "effect"
import {
  agentContext, compactAgentContext, createCompactContextCache, digestSource,
  prepareResourceContextGraph, preparePropertyContextGraph, planDigest,
  parseResourceGraph, resourceGraphJsonLd, checkResourceGraphProfile, parseDomainProfile,
  type ResourceGraph, type DomainProfile,
} from "../src/index.js"

export const evidenceNamespace = "urn:usl:context-remediation:"
export const loadRemediationResearch = () => ({
  graph: Either.getOrThrowWith(parseResourceGraph(readFileSync(new URL("../research/context-remediation/graph.json", import.meta.url), "utf8")), error => error),
  profile: JSON.parse(readFileSync(new URL("../research/context-remediation/profile.json", import.meta.url), "utf8")) as unknown,
})

/** Attributed claims and exact role/type contracts are checked independently of paper truth. */
export const checkRemediationResearch = (graph: ResourceGraph, profile: unknown) => {
  const report = checkResourceGraphProfile(graph, profile)
  assert.equal(report.status, "CONFORMS", JSON.stringify(report.issues))
  const nodes = new Map(graph.resources.map(node => [node.id, node]))
  const is = (node: ResourceGraph["resources"][number], type: string) => node.types.includes(evidenceNamespace + type)
  const role = (link: ResourceGraph["links"][number], name: string) => link.participants.find(p => p.role === name)?.resource
  const claims = graph.resources.filter(node => is(node, "Claim"))
  const sources = graph.resources.filter(node => is(node, "Source"))
  assert.equal(claims.length, 5)
  assert.equal(sources.length, 10)
  for (const source of sources) {
    assert.equal(source.metadata?.sourceKind, "EXTERNAL_PRIMARY")
    assert.equal(source.metadata?.authorityClass, "SECONDARY_AI", "the source record/summary is agent-authored")
    assert.equal(source.locator, source.metadata?.url)
    assert.match(String(source.metadata?.version), /\S/)
    assert.ok(Array.isArray(source.metadata?.sectionsRead) && source.metadata.sectionsRead.length > 0)
  }
  for (const claim of claims) {
    assert.equal(claim.metadata?.authorityClass, "SECONDARY_AI")
    assert.equal(claim.metadata?.epistemicStatus, "DESIGN_INTERPRETATION")
    const expected = claim.metadata?.sourceIds
    assert.ok(Array.isArray(expected) && expected.length > 0)
    const actual = graph.links.filter(l => l.meaning === evidenceNamespace + "informs" && role(l, "claim") === claim.id).map(l => role(l, "source"))
    assert.deepEqual([...actual].sort(), [...expected].sort())
    for (const source of expected) { assert.equal(typeof source, "string"); assert.ok(is(nodes.get(String(source))!, "Source")) }
  }
  const addresses = graph.links.filter(l => l.meaning === evidenceNamespace + "addresses")
  const results = ["roles", "properties", "target", "cache"].map(id => {
    const solution = evidenceNamespace + "solution:" + id, finding = evidenceNamespace + "finding:" + id
    assert.ok(addresses.some(l => role(l, "solution") === solution && role(l, "finding") === finding))
    const checks = graph.links.filter(l => l.meaning === evidenceNamespace + "checkedBy" && role(l, "solution") === solution)
    assert.deepEqual(checks.map(l => role(l, "test")), [evidenceNamespace + "test:" + id])
    assert.equal(nodes.get(solution)?.metadata?.semanticTruth, "NOT_EVALUATED")
    assert.equal(nodes.get(solution)?.metadata?.modelEfficacy, "NOT_MEASURED")
    return { finding, solution, test: evidenceNamespace + "test:" + id }
  })
  return { status: "LOCAL_CONTRACT_CHECKED", sources: sources.length, claims: claims.length, competencies: results, semanticTruth: "NOT_EVALUATED", modelEfficacy: "NOT_MEASURED" }
}

export const contextRemediationDemo = () => {
  const type = (name: string) => `urn:demo:${name}`
  const graph: ResourceGraph = { schema: "usl-resource-graph/v1",
    resources: [{ id: "code", types: [type("Code")], locator: "https://example.invalid/code", metadata: { revision: "v1", owner: "demo" } },
      { id: "spec", types: [type("Requirement")], locator: "https://example.invalid/spec" },
      { id: "run", types: [type("Run")], locator: "https://example.invalid/run" },
      ...Array.from({ length: 70 }, (_, i) => ({ id: `noise${i}`, types: [type("Requirement")], locator: `https://example.invalid/noise${i}` }))],
    meanings: [{ id: "implements", description: "Declared implementation with explicit specification and evidence roles." }],
    links: [...Array.from({ length: 70 }, (_, i) => ({ id: `noise${String(i).padStart(2, "0")}`, meaning: "implements", participants: [
      { role: "implementation", resource: "code" }, { role: "specification", resource: `noise${i}` }, { role: "evidence", resource: "run" }] })),
      { id: "zz-target", meaning: "implements", participants: [{ role: "implementation", resource: "code" }, { role: "specification", resource: "spec" }, { role: "evidence", resource: "run" }] }] }
  const profile: DomainProfile = { schema: "usl-domain-profile/v1", id: type("profile"), version: "1", closedMeanings: true,
    meanings: [{ id: "implements", allowExtraRoles: false, roles: [["implementation", "Code"], ["specification", "Requirement"], ["evidence", "Run"]].map(([role, t]) => ({ role: role!, required: true, types: [type(t!)], metadata: [] })) }] }
  const raw = JSON.stringify(graph), sourceDigest = digestSource(raw)
  const prepared = Either.getOrThrow(prepareResourceContextGraph(raw, { namespace: "demo.context", profile, expectedSourceDigest: sourceDigest }))
  const changed = structuredClone(graph); changed.resources[0]!.types = [type("Dataset")]
  const changedRaw = JSON.stringify(changed)
  const rejectedRole = Either.isLeft(prepareResourceContextGraph(changedRaw, { namespace: "demo.context", profile, expectedSourceDigest: digestSource(changedRaw) }))
  const query = { focus: prepared.identities.resources.code!, target: prepared.identities.resources.spec!, maxResources: 4, maxLinks: 4 }
  const baseline = Either.getOrThrow(agentContext(prepared.plan, query))
  const selected = { ...query, targetPriority: "DIRECT_TARGET_FIRST" as const }
  const priority = Either.getOrThrow(agentContext(prepared.plan, selected))
  const packet = Either.getOrThrow(compactAgentContext(prepared.plan, selected, { maxBytes: 32768 }))
  const cache = createCompactContextCache({ maxEntries: 4, maxBytes: 65536 })
  const scope = { receiver: "reviewer", session: "task-demo", epoch: 1 }
  const expected = { planDigest: planDigest(prepared.plan), contextDigest: packet.contextDigest }
  const accepted = cache.receive(scope, packet.text, expected)
  assert.equal(accepted.status, "READY")
  const known = cache.knownContextDigest(scope, planDigest(prepared.plan))
  assert.notEqual(known, null)
  const unchanged = Either.getOrThrow(compactAgentContext(prepared.plan, selected, { maxBytes: 32768, knownContextDigest: known! }))
  const reused = cache.receive(scope, unchanged.text, expected)
  const newScope = { ...scope, epoch: 2 }
  const miss = cache.receive(newScope, unchanged.text, expected)
  assert.equal(miss.status, "NEED_FULL")
  // Exactly one local full retry; this is a host example, not a remote protocol.
  const fallback = cache.receive(newScope, Either.getOrThrow(compactAgentContext(prepared.plan, selected, { maxBytes: 32768 })).text, expected)
  const pg = { nodes: [{ uid: "a", properties: { weight: 1 } }, { uid: "b", properties: {} }], relations: [{ uid: "ab", type: "RELATED", from_uid: "a", to_uid: "b", properties: { score: 0.1 } }] }
  const pgRaw = JSON.stringify(pg), pgChanged = structuredClone(pg); pgChanged.nodes[0]!.properties.weight = 9
  const pgNext = JSON.stringify(pgChanged)
  const before = Either.getOrThrow(preparePropertyContextGraph(pgRaw, { namespace: "demo.pg", kgSource: "fixture", expectedSourceDigest: digestSource(pgRaw) }))
  const after = Either.getOrThrow(preparePropertyContextGraph(pgNext, { namespace: "demo.pg", kgSource: "fixture", expectedSourceDigest: digestSource(pgNext) }))
  assert.equal(rejectedRole, true)
  assert.equal(baseline.target?.status, "NOT_FOUND_WITHIN_LIMITS")
  assert.equal(priority.target?.status, "FOUND")
  assert.equal(reused.status, "READY")
  assert.equal(fallback.status, "READY")
  if (reused.status === "READY") assert.equal(reused.text, packet.text)
  assert.notEqual(planDigest(before.plan), planDigest(after.plan))
  return { status: "PASS", scope: "LOCAL_SYNTHETIC_WORKFLOW", roleMismatchRejected: rejectedRole,
    propertyChangePreserved: true, baselineTarget: baseline.target?.status, priorityTarget: priority.target?.status,
    coverageComplete: priority.coverage.complete, cacheHit: reused.status, changedEpoch: miss.status, fullFallback: fallback.status,
    semanticTruth: "NOT_EVALUATED", externalFreshness: "NOT_OBSERVED", modelEfficacy: "NOT_MEASURED" }
}

const main = () => {
  const mode = process.argv[2] ?? "check"
  if (process.argv.length > 3 || !["check", "graph", "jsonld", "demo"].includes(mode)) throw new Error("usage: context-remediation.ts [check|graph|jsonld|demo]")
  if (mode === "demo") return console.log(JSON.stringify(contextRemediationDemo(), null, 2))
  const { graph, profile } = loadRemediationResearch()
  const checked = checkRemediationResearch(graph, profile)
  const output = mode === "check" ? checked : mode === "graph" ? graph : Either.getOrThrow(resourceGraphJsonLd(JSON.stringify(graph), { namespace: "usl.context.remediation", profile: parseDomainProfile(profile), metadataMode: "descriptors" }))
  console.log(JSON.stringify(output, null, 2))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
