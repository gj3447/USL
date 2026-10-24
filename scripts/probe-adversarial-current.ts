/** Bounded local audit. Exit 1 means a reproduced unmet invariant, not a passing regression suite.
 * Run with --rdf under scripts/requirements-standards.txt to check the JSON-LD with RDFLib.
 * No remote resolvers, model calls, repository mutations or persistent owner state.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { Effect, Either } from "effect"
import { connectUsl } from "../src/adapters.js"
import { captureAdaptedGraph, DEFAULT_USL_POLICY } from "../src/application.js"
import { adaptResourceGraph, resourceGraphJsonLd, type ResourceGraph } from "../src/integrations/resource-graph.js"
import { adaptPropertyGraph } from "../src/integrations/property-graph.js"
import { adaptFederatedGraph, federationIdentity } from "../src/integrations/federation.js"
import { createOmcWorkspaceConsumer, type OmcWorkspaceFetch } from "../src/integrations/omc-workspace.js"
import { agentContext } from "../src/language/navigation.js"
import { compactAgentContext } from "../src/language/compact.js"
import { planDigest } from "../src/language/digest.js"

const results: Array<{ id: string; status: "PASS" | "FAIL" | "LIMITATION" | "NOT_RUN"; detail: unknown }> = []
const emit = (id: string, status: typeof results[number]["status"], detail: unknown) => { results.push({ id, status, detail }) }
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
const adapt = (graph: ResourceGraph) => Either.getOrThrowWith(adaptResourceGraph(JSON.stringify(graph), { namespace: "audit" }), e => e)
const context = (graph: ReturnType<typeof adapt>, focus: string, target?: string) => Either.getOrThrow(agentContext(graph.plan, {
  focus: graph.identities.resources[focus]!, ...(target === undefined ? {} : { target: graph.identities.resources[target]! }),
}))
const resource = (id: string) => ({ id, types: ["urn:audit:Resource"], locator: `https://example.invalid/${id}` })
const base = (): ResourceGraph => ({ schema: "usl-resource-graph/v1", resources: [resource("a"), resource("b"), resource("c")],
  meanings: [{ id: "m", description: "A declaration with explicit roles." }],
  links: [{ id: "ab", meaning: "m", participants: [{ role: "from", resource: "a" }, { role: "to", resource: "b" }] }] })

// Required evidence must survive into the delivered context, not merely the plan hash.
const isolated: ResourceGraph = { schema: "usl-resource-graph/v1", resources: [{ ...resource("isolated"),
  metadata: { requiredEvidence: "ISOLATED_EVIDENCE_SENTINEL" } }], meanings: [], links: [] }
const isolatedGraph = adapt(isolated), isolatedContext = context(isolatedGraph, "isolated")
const isolatedCompact = Either.getOrThrow(compactAgentContext(isolatedGraph.plan, { focus: isolatedGraph.identities.resources.isolated! }))
const isolatedConnection = connectUsl({ read: () => Effect.succeed(JSON.stringify(isolated)), adapt: raw => adaptResourceGraph(raw, { namespace: "audit" }) })
const isolatedEnvelope = await Effect.runPromise(isolatedConnection.context(undefined, { focus: "isolated" }, { compact: true }))
emit("F1-isolated-context", JSON.stringify(isolatedEnvelope).includes("ISOLATED_EVIDENCE_SENTINEL") ? "PASS" : "FAIL", {
  planHasEvidence: JSON.stringify(isolatedGraph.plan).includes("ISOLATED_EVIDENCE_SENTINEL"),
  fullHasEvidence: JSON.stringify(isolatedContext).includes("ISOLATED_EVIDENCE_SENTINEL"),
  compactHasEvidence: isolatedCompact.text.includes("ISOLATED_EVIDENCE_SENTINEL"),
  connectionHasEvidence: JSON.stringify(isolatedEnvelope).includes("ISOLATED_EVIDENCE_SENTINEL"),
  complete: isolatedContext.coverage.complete, retainedLinks: isolatedContext.links.length,
})
const unary = base()
unary.links = [{ id: "one", meaning: "m", participants: [{ role: "subject", resource: "a" }], metadata: { instruction: "UNARY_EVIDENCE_SENTINEL" } }]
const unaryGraph = adapt(unary), unaryContext = context(unaryGraph, "a")
emit("F1-unary-context", JSON.stringify(unaryContext).includes("UNARY_EVIDENCE_SENTINEL") ? "PASS" : "FAIL", {
  complete: unaryContext.coverage.complete, retainedLinks: unaryContext.links.length,
  descriptorInPlan: unaryGraph.plan.links.length, deliveredEvidence: JSON.stringify(unaryContext).includes("UNARY_EVIDENCE_SENTINEL"),
})

// A stalled transport can ignore AbortSignal while doing real work. Release every fixture promise.
let active = 0, maximumActive = 0, aborts = 0
const releases: Array<() => void> = [], pending: Promise<OmcWorkspaceFetch>[] = []
const consumer = createOmcWorkspaceConsumer({ ownerResourceId: "owner:fixture", allowedRoots: [process.cwd()], timeoutMs: 2,
  selection: { resource: "r", representation: "rep" },
  bindings: { schema: "usl-resource-bindings/v1", resources: [{ id: "r", representations: [{ id: "rep", kind: "workspace",
    relation: "working-copy", workspace: "w", path: "file", digest: `sha256:${"0".repeat(64)}` }] }] },
  fetchCurrent: signal => {
    active++; maximumActive = Math.max(maximumActive, active)
    signal.addEventListener("abort", () => { aborts++ }, { once: true })
    const promise = new Promise<OmcWorkspaceFetch>((_resolve, reject) => releases.push(() => { active--; reject(new Error("probe cleanup")) }))
    pending.push(promise)
    return promise
  },
})
const holds = []
try { for (let i = 0; i < 12; i++) holds.push(await consumer.read()) }
finally { releases.forEach(release => release()); await Promise.allSettled(pending) }
emit("F2-owner-fetch-lifetime", maximumActive <= 1 ? "PASS" : "FAIL", { maximumActive, aborts, results: holds, activeAfterCleanup: active })

// A small native source can exceed the default snapshot limit after repeated metadata expansion.
const large: ResourceGraph = { schema: "usl-resource-graph/v1",
  resources: [{ ...resource("hub"), metadata: { text: "x".repeat(16384) } }, ...Array.from({ length: 64 }, (_, i) => resource(`r${i}`))],
  meanings: [{ id: "m", description: "A related resource." }],
  links: Array.from({ length: 64 }, (_, i) => ({ id: `l${i}`, meaning: "m", participants: [{ role: "a", resource: "hub" }, { role: "b", resource: `r${i}` }] })),
}
const expanded = adapt(large)
let snapshotBoundary = "ACCEPTED"
try { captureAdaptedGraph(expanded, DEFAULT_USL_POLICY.maxInputBytes) } catch (error) { snapshotBoundary = String(error) }
emit("L1-metadata-amplification", "LIMITATION", { sourceBytes: size(large), snapshotBytes: size(expanded), defaultLimit: DEFAULT_USL_POLICY.maxInputBytes, snapshotBoundary })
const descriptorSnapshot = Either.getOrThrow(adaptResourceGraph(JSON.stringify(large), { namespace: "audit", metadataMode: "descriptors" }))
captureAdaptedGraph(descriptorSnapshot, DEFAULT_USL_POLICY.maxInputBytes)
emit("L1-descriptor-profile", "PASS", { adapter: descriptorSnapshot.source.adapter, snapshotBytes: size(descriptorSnapshot), defaultLimit: DEFAULT_USL_POLICY.maxInputBytes })

const pg = { nodes: [{ uid: "a", properties: { weight: 1 } }, { uid: "b", properties: {} }],
  relations: [{ uid: "ab", from_uid: "a", to_uid: "b", type: "RELATED", properties: { score: 0.1 } }] }
const pgChanged = structuredClone(pg); pgChanged.nodes[0]!.properties.weight = 9; pgChanged.relations[0]!.properties.score = 0.9
const pgAdapt = (input: unknown) => Either.getOrThrow(adaptPropertyGraph(JSON.stringify(input), { namespace: "audit", kgSource: "fixture" }))
const pgBefore = pgAdapt(pg), pgAfter = pgAdapt(pgChanged)
emit("L2-property-loss", "LIMITATION", { sourceChanged: pgBefore.source.digest !== pgAfter.source.digest,
  planChanged: planDigest(pgBefore.plan) !== planDigest(pgAfter.plan), nodeWeight: [1, 9], edgeScore: [0.1, 0.9] })
const pgFull = (input: unknown) => Either.getOrThrow(adaptPropertyGraph(JSON.stringify(input), { namespace: "audit", kgSource: "fixture", preserveProperties: true }))
assert.notEqual(planDigest(pgFull(pg).plan), planDigest(pgFull(pgChanged).plan))
emit("L2-property-preserving-profile", "PASS", { adapter: pgFull(pg).source.adapter, nodeAndEdgePropertyChangesBound: true })

const mutations: Array<(graph: ResourceGraph) => void> = [
  g => { g.resources.push(structuredClone(g.resources[0]!)) },
  g => { g.meanings.push(structuredClone(g.meanings[0]!)) },
  g => { g.links.push(structuredClone(g.links[0]!)) },
  g => { g.links[0]!.meaning = "missing" },
  g => { g.links[0]!.participants[0]!.resource = "missing" },
  g => { g.links[0]!.participants[1]!.role = "from" },
  g => { g.links[0]!.participants = [] },
  g => { g.resources[0]!.types = ["unqualified"] },
  g => { g.resources[0]!.types = ["urn:bad:%XX"] },
  g => { g.resources[0]!.locator = "sql://unregistered/table" },
  g => { g.provenance = { sources: ["missing"] } },
  g => { g.links[0]!.id = "urn:usl:descriptor:a" },
]
for (const mutate of mutations) { const g = base(); mutate(g); assert.ok(Either.isLeft(adaptResourceGraph(JSON.stringify(g), { namespace: "audit" }))) }
emit("C1-invalid-structure", "PASS", { rejectedMutations: mutations.length })

// Independent raw-hypergraph BFS oracle; no USL traversal helper is used to compute expected paths.
let state = 0x55aa2026, queries = 0, witnesses = 0
const random = (n: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % n }
for (let sample = 0; sample < 256; sample++) {
  const graph: ResourceGraph = { schema: "usl-resource-graph/v1", resources: Array.from({ length: 10 }, (_, i) => resource(`r${i}`)),
    meanings: [{ id: "m", description: "Seeded roles; reachability only." }],
    links: Array.from({ length: 12 + random(13) }, (_, i) => ({ id: `l${i}`, meaning: "m",
      participants: Array.from({ length: 1 + random(4) }, (_, role) => ({ role: `p${role}`, resource: `r${random(10)}` })) })),
  }
  const a = adapt(graph)
  const reordered = structuredClone(graph); reordered.resources.reverse(); reordered.links.reverse()
  for (const link of reordered.links) link.participants.reverse()
  assert.equal(planDigest(a.plan), planDigest(adapt(reordered).plan))
  for (let q = 0; q < 8; q++) {
    const focus = `r${random(10)}`, target = `r${random(10)}`, directed = q % 2 === 0
    const distance = new Map([[focus, 0]]), frontier = [focus]
    for (let i = 0; i < frontier.length; i++) {
      const at = frontier[i]!
      for (const link of graph.links) for (const enter of link.participants.filter(p => p.resource === at)) {
        for (const exit of link.participants) {
          if (enter.role === exit.role || (directed && !(enter.role === "p0" && exit.role === "p1"))) continue
          if (!distance.has(exit.resource)) { distance.set(exit.resource, distance.get(at)! + 1); frontier.push(exit.resource) }
        }
      }
    }
    const routes = directed ? graph.links.filter(l => l.participants.length >= 2).map(l => ({
      meaning: a.plan.links.find(x => x.name === a.identities.links[l.id])!.meaning, enter: "p0", exit: "p1",
    })) : undefined
    const result = Either.getOrThrow(agentContext(a.plan, { focus: a.identities.resources[focus]!, target: a.identities.resources[target]!,
      maxHops: 32, maxResources: 1000, maxLinks: 2000, maxVisits: 20000, ...(routes === undefined ? {} : { routes }) }))
    assert.equal(result.coverage.complete, true)
    assert.equal(result.target?.status, distance.has(target) ? "FOUND" : "NOT_FOUND_IN_SCOPE")
    const reverse = new Map(Object.entries(a.identities.resources).map(([id, symbol]) => [symbol, id]))
    assert.deepEqual(new Set(result.paths.map(p => reverse.get(p.resource))), new Set(distance.keys()))
    for (const path of result.paths) {
      assert.equal(path.steps.length, distance.get(reverse.get(path.resource)!))
      let at = a.identities.resources[focus]!
      for (const step of path.steps) {
        const link = a.plan.links.find(l => l.name === step.link)!
        assert.equal(step.from, at)
        assert.ok(link.participants.some(p => p.role === step.enteredRole && p.resource === at))
        assert.ok(link.participants.some(p => p.role === step.exitedRole && p.resource === step.to))
        at = step.to; witnesses++
      }
      assert.equal(at, path.resource)
    }
    queries++
  }
}
emit("C2-seeded-hypergraph-oracle", "PASS", { seed: "0x55aa2026", graphs: 256, queries, witnessSteps: witnesses, roleOrderMetamorphisms: 256 })

const fed = Either.getOrThrow(adaptFederatedGraph(JSON.stringify({ schema: "usl-federation/v1", namespace: "audit",
  members: ["ownerA", "ownerB"].map(id => ({ id, format: "resource-graph", source: JSON.stringify(base()) })) })))
assert.notEqual(fed.identities.resources[federationIdentity("ownerA", "a")], fed.identities.resources[federationIdentity("ownerB", "a")])
assert.equal(Either.getOrThrow(agentContext(fed.plan, { focus: fed.identities.resources[federationIdentity("ownerA", "a")]!,
  target: fed.identities.resources[federationIdentity("ownerB", "a")]! })).target?.status, "NOT_FOUND_IN_SCOPE")
emit("C3-federation-owner-identity", "PASS", "Equal native IDs and locators did not merge owners or invent a bridge.")

const full = Either.getOrThrow(compactAgentContext(unaryGraph.plan, { focus: unaryGraph.identities.resources.a! }))
const cached = Either.getOrThrow(compactAgentContext(unaryGraph.plan, { focus: unaryGraph.identities.resources.a! }, { knownContextDigest: full.contextDigest }))
assert.equal(cached.mode, "UNCHANGED")
assert.ok(Either.isLeft(compactAgentContext(unaryGraph.plan, { focus: unaryGraph.identities.resources.a! }, { maxBytes: 1 })))
const changedUnary = structuredClone(unary); changedUnary.links[0]!.metadata = { instruction: "CHANGED_EVIDENCE" }
const changedGraph = adapt(changedUnary)
assert.equal(Either.getOrThrow(compactAgentContext(changedGraph.plan, { focus: changedGraph.identities.resources.a! }, { knownContextDigest: full.contextDigest })).mode, "FULL")
emit("C4-compact-cache-and-budget", "PASS", "Exact cache reuse, metadata-change invalidation, and one-byte budget rejection.")

let resolverCalls = 0
const denied = connectUsl({ read: () => Effect.succeed(JSON.stringify(base())), adapt: raw => adaptResourceGraph(raw, { namespace: "audit" }),
  policy: { ...DEFAULT_USL_POLICY, allowedLocators: [], resolvers: { resolve: () => { resolverCalls++; return Effect.die("unexpected IO") } } } })
await Effect.runPromise(denied.observe(undefined))
assert.equal(resolverCalls, 0)
emit("C5-denied-observation", "PASS", { resolverCalls })

const crowd = base(); crowd.resources = [resource("a"), resource("target"), ...Array.from({ length: 70 }, (_, i) => resource(`noise${i}`))]
crowd.links = [...Array.from({ length: 70 }, (_, i) => ({ id: `n${String(i).padStart(2, "0")}`, meaning: "m", participants: [{ role: "from", resource: "a" }, { role: "to", resource: `noise${i}` }] })),
  { id: "zz-target", meaning: "m", participants: [{ role: "from", resource: "a" }, { role: "to", resource: "target" }] }]
const crowded = context(adapt(crowd), "a", "target")
assert.equal(crowded.target?.status, "NOT_FOUND_WITHIN_LIMITS")
assert.equal(crowded.coverage.complete, false)
emit("L3-budget-crowding", "LIMITATION", { targetStatus: crowded.target?.status, limitsReached: crowded.coverage.limitsReached,
  meaning: "A direct target exists; unrelated earlier links consume the default resource budget. Incompleteness is correctly disclosed." })

if (process.argv.includes("--rdf")) {
  const graph = base(); graph.resources[0]!.types = ["usl:Document", "prov:Custom", "urn:safe:Type"]
  const rdf = Either.getOrThrow(resourceGraphJsonLd(JSON.stringify(graph), { namespace: "audit" }))
  const result = spawnSync("python3", ["-c", `import json,sys,rdflib
from rdflib import Graph,URIRef,RDF
g=Graph().parse(data=sys.stdin.read(),format='json-ld')
actual=sorted(str(t) for t in g.objects(URIRef('urn:usl:audit:resource:a'),RDF.type))
print(json.dumps({'rdflib':rdflib.__version__,'types':actual,'preserved':all(t in actual for t in ['usl:Document','prov:Custom','urn:safe:Type'])}))`],
  { input: JSON.stringify(rdf), encoding: "utf8", timeout: 30000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`RDF oracle failed: ${result.error ?? result.stderr}`)
  const detail = JSON.parse(result.stdout) as { preserved: boolean }
  emit("F3-jsonld-type-identity", detail.preserved ? "PASS" : "FAIL", detail)
} else emit("F3-jsonld-type-identity", "NOT_RUN", "Run with --rdf and the pinned RDFLib environment.")

console.log(JSON.stringify({ schema: "usl-adversarial-probe/v1", results,
  failures: results.filter(r => r.status === "FAIL").map(r => r.id) }, null, 2))
process.exitCode = results.some(r => r.status === "FAIL") ? 1 : 0
