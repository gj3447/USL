/**
 * Explicit local ecosystem contract. It never registers a workspace, permits a
 * read, invokes a model, or writes an owner graph. The only cross-owner edge is
 * marked TEST_ONLY because it is a caller declaration rather than owner fact.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { test } from "node:test"
import { Effect, Either, Layer } from "effect"
import { adapterResult } from "../src/adapters.js"
import { adaptFederatedGraph, federationBridgeIdentity, federationIdentity } from "../src/integrations/federation.js"
import { resourceDescriptorId } from "../src/integrations/resource-graph.js"
import { hswmDigest, prepareHswmAdapterArguments, type HswmObservationPolicyV2 } from "../src/integrations/hswm.js"
import { formatLocator } from "../src/locator.js"
import { observeProgram } from "../src/language/index.js"
import { agentContext } from "../src/language/navigation.js"
import type { ProgramObservation } from "../src/language/runtime.js"
import { Resolvers } from "../src/resolve.js"
import type { Locator, Resolution } from "../src/domain.js"
import { collectOwnerSources } from "./helpers/ecosystem-sources.mjs"
import { projectHswmLocally } from "./helpers/ecosystem-hswm.mjs"

const fixedNowMs = 1_792_195_200_000
const fixedNowSeconds = fixedNowMs / 1000
const roots = {
  hswmRoot: process.env.USL_ECOSYSTEM_HSWM_ROOT,
  hohRoot: process.env.USL_ECOSYSTEM_HOH_ROOT,
  greatFlowRoot: process.env.USL_ECOSYSTEM_GREAT_FLOW_ROOT,
  omcRoot: process.env.USL_ECOSYSTEM_OMC_ROOT,
}
const fixtureHash = (value: string) => createHash("sha256").update(value).digest("hex")
const skip = process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1"

type PropertyGraph = { readonly nodes: ReadonlyArray<{ readonly uid: string; readonly properties?: { readonly name?: string } }>; readonly relations: ReadonlyArray<{ readonly uid: string }> }
type ResourceGraph = { readonly resources: ReadonlyArray<{ readonly id: string }> }
const hohResource = (raw: string) => {
  const graph = JSON.parse(raw) as PropertyGraph
  const selected = graph.nodes.filter(node => node.uid === "component:python-feedback" && node.properties?.name === "Python feedback owner during cutover")
  assert.equal(selected.length, 1, "HOH feedback-owner node must remain uniquely identifiable")
  return selected[0]!.uid
}
const greatFlowResource = (raw: string) => {
  const graph = JSON.parse(raw) as PropertyGraph
  const selected = graph.nodes.filter(node => node.uid === "workspace:persona:monsoon")
  assert.equal(selected.length, 1, "THE GREAT FLOW selected persona must remain uniquely identifiable")
  return selected[0]!.uid
}
const resourceGraphResource = (raw: string) => {
  const graph = JSON.parse(raw) as ResourceGraph
  const selected = graph.resources.filter(resource => resource.id === "omc:placement:usl")
  assert.equal(selected.length, 1, "OMC USL placement resource must remain uniquely identifiable")
  return selected[0]!.id
}

const noReadResolvers = Layer.succeed(Resolvers, {
  resolve: (_locator: Locator): Effect.Effect<Resolution, never> => Effect.die("deny-all observation must not resolve"),
})
const memoryResolvers = Layer.succeed(Resolvers, {
  resolve: (locator: Locator): Effect.Effect<Resolution, never> => Effect.succeed({
    locator, resolvedLocator: formatLocator(locator), contentHash: fixtureHash(`TEST_ONLY:${formatLocator(locator)}`),
    resolvedAt: "2026-10-17T00:00:00.000Z", guaranteeLevel: "pure", matchCount: 1,
  }),
})

const policyFor = (plan: Parameters<typeof observeProgram>[0], report: ProgramObservation, link: string): HswmObservationPolicyV2 => ({
  schema_version: "hswm-usl-observation-policy/v2", namespace: plan.namespace,
  plan_digest: hswmDigest(plan), usl_plan_digest: report.planDigest, source_digest: report.sourceDigest,
  max_age_seconds: 60,
  // TEST_ONLY is a local transport fixture; it is not an owner permit.
  bindings: [{ link, role: "test_only_reference", field: "resolves" }],
  resources: [
    ...report.resources.map(row => ({ name: row.name,
      content_hash: row.resolution?.contentHash ?? fixtureHash(`TEST_ONLY:DENIED:${row.name}`),
      resolved_locator: row.resolution?.resolvedLocator ?? row.locator })),
    ...report.groundings.map(row => ({ name: `meaning:${row.name}`,
      content_hash: row.resolution?.contentHash ?? fixtureHash(`TEST_ONLY:DENIED:meaning:${row.name}`),
      resolved_locator: row.resolution?.resolvedLocator ?? row.locator })),
  ],
})

const assertProjectionPair = (pair: { native: unknown; python: unknown }, expected: "UNRESOLVED" | "READY") => {
  assert.deepEqual(pair.native, pair.python, "native and Python pure projectors must agree")
  const projection = pair.native as { schema_version?: unknown; status?: unknown; observations?: unknown; usl?: { source_binding?: unknown } }
  assert.equal(projection.schema_version, "hswm-usl-observation-projection/v2")
  assert.equal(projection.status, expected)
  assert.equal(projection.usl?.source_binding, "ABSENT")
  assert.ok(Array.isArray(projection.observations))
}

const captureSnapshot = async (hswmRoot: string, envelope: unknown, nativeSourceDigest: string, hswmPlanDigest: string) => {
  const module = await import(pathToFileURL(join(hswmRoot, "src", "hswm", "effect-runtime", "src", "usl-native-snapshot.ts")).href) as {
    captureUslNativeSnapshot: (input: unknown, expected: { nativeSourceDigest: string; hswmPlanDigest: string }) => unknown
  }
  const result = module.captureUslNativeSnapshot(envelope, { nativeSourceDigest, hswmPlanDigest }) as Either.Either<unknown, unknown>
  return result
}

test("federated HOH/TGF/OMC snapshot stays UNRESOLVED without read authority and both HSWM projectors agree", {
  skip, timeout: 45_000,
}, async t => {
  for (const [name, root] of Object.entries(roots)) {
    assert.ok(root, `${name} must be set explicitly for the opt-in integration`)
    assert.ok((await stat(root)).isDirectory(), `${name} must name a local directory`)
  }
  const { hoh, great_flow, omc } = await collectOwnerSources({ hohRoot: roots.hohRoot!, greatFlowRoot: roots.greatFlowRoot!, omcRoot: roots.omcRoot! }, fixedNowMs)
  const bridgeId = "TEST_ONLY_HOH_TGF_OMC_CONTEXT"
  const raw = JSON.stringify({ schema: "usl-federation/v1", namespace: "usl.ecosystem.native.test", members: [
    { id: "hoh", format: "property-graph", source: hoh },
    { id: "great_flow", format: "property-graph", source: great_flow },
    { id: "omc", format: "resource-graph", source: omc },
  ], bridges: [{ id: bridgeId, description: "TEST_ONLY caller context bridge; no owner authorization or semantic truth claim.", participants: [
    { role: "hoh_context", member: "hoh", resource: hohResource(hoh) },
    { role: "great_flow_context", member: "great_flow", resource: greatFlowResource(great_flow) },
    { role: "omc_context", member: "omc", resource: resourceGraphResource(omc) },
  ] }], selection: { links: [federationBridgeIdentity(bridgeId),
    federationIdentity("omc", resourceDescriptorId(resourceGraphResource(omc)))] } })
  assert.ok(Buffer.byteLength(raw, "utf8") <= 1024 * 1024, "bounded owner sources must fit the federation adapter contract")
  const graph = Either.getOrThrow(adaptFederatedGraph(raw))
  assert.equal(graph.plan.links.length, 2, "only the declared bridge and selected OMC unary descriptor cross the HSWM boundary")
  const link = graph.identities.links[federationBridgeIdentity(bridgeId)]
  assert.ok(link, "explicit TEST_ONLY bridge must retain owner-qualified participants")
  const hohPlanResource = graph.identities.resources[federationIdentity("hoh", hohResource(hoh))]
  const tgfPlanResource = graph.identities.resources[federationIdentity("great_flow", greatFlowResource(great_flow))]
  assert.ok(hohPlanResource && tgfPlanResource)
  const context = Either.getOrThrow(agentContext(graph.plan, { focus: hohPlanResource, target: tgfPlanResource }))
  assert.equal(context.target?.status, "FOUND", "the explicit bridge must provide a bounded cross-owner navigation witness")
  const report = await Effect.runPromise(observeProgram(graph.plan, { links: [link], allowedLocators: [] }).pipe(Effect.provide(noReadResolvers)))
  assert.equal(report.status, "UNRESOLVED")
  assert.equal(report.metrics.resolverCalls, 0)
  assert.ok(report.resources.every(row => row.status === "DENIED"), "no owner read authority is represented as DENIED")
  const prepared = prepareHswmAdapterArguments({ plan: graph.plan, report, policy: policyFor(graph.plan, report, link),
    allowed_reads: [["test_only_reference", "resolves"]], now: fixedNowSeconds, revision: "TEST_ONLY_NOAUTHORITY" })
  assert.throws(() => prepareHswmAdapterArguments({ ...prepared, allowed_reads: [] }), /caller-authorized/, "revoked local read scope must reject before projection")
  const envelope = adapterResult(graph, prepared)
  assert.ok(Either.isRight(await captureSnapshot(roots.hswmRoot!, envelope, graph.source.digest, prepared.policy.plan_digest)))
  const tampered = structuredClone(envelope) as { receipt: { digest: string } }
  tampered.receipt.digest = `sha256:${"0".repeat(64)}`
  assert.ok(Either.isLeft(await captureSnapshot(roots.hswmRoot!, tampered, graph.source.digest, prepared.policy.plan_digest)), "HSWM must reject a tampered adapter receipt")
  const pair = await projectHswmLocally(roots.hswmRoot!, prepared)
  assertProjectionPair(pair, "UNRESOLVED")
  t.diagnostic(JSON.stringify({ testOnly: true, authority: "NOT_GRANTED", sourceDigest: graph.source.digest,
    planDigest: prepared.policy.plan_digest, status: (pair.native as { status: unknown }).status }))
})

test("TEST_ONLY memory resolver can make a federated readiness projection without owner data or authority", {
  skip, timeout: 45_000,
}, async t => {
  assert.ok(roots.hswmRoot, "hswmRoot must be set explicitly for the opt-in integration")
  const raw = JSON.stringify({ schema: "usl-federation/v1", namespace: "usl.ecosystem.memory.fixture", members: [
    { id: "hoh", format: "property-graph", source: JSON.stringify({ nodes: [{ uid: "h", properties: { locator: "https://example.test/hoh" } }, { uid: "h_context", properties: { locator: "https://example.test/hoh-context" } }], relations: [{ uid: "h_link", from_uid: "h", to_uid: "h_context", type: "TEST_ONLY" }] }) },
    { id: "great_flow", format: "property-graph", source: JSON.stringify({ nodes: [{ uid: "g", properties: { locator: "https://example.test/great-flow" } }, { uid: "g_context", properties: { locator: "https://example.test/great-flow-context" } }], relations: [{ uid: "g_link", from_uid: "g", to_uid: "g_context", type: "TEST_ONLY" }] }) },
    // A real resource graph produces a unary resource-description relation.
    // This guards the HSWM v2 unary compatibility fix using only memory data.
    { id: "memory", format: "resource-graph", source: JSON.stringify({ schema: "usl-resource-graph/v1", resources: [{ id: "m", types: ["urn:test:Memory"], locator: "https://example.test/memory" }], meanings: [], links: [] }) },
  ], bridges: [{ id: "TEST_ONLY_MEMORY_READY", description: "TEST_ONLY memory resolver fixture.", participants: [
    { role: "hoh", member: "hoh", resource: "h" }, { role: "great_flow", member: "great_flow", resource: "g" }, { role: "memory", member: "memory", resource: "m" },
  ] }] })
  const graph = Either.getOrThrow(adaptFederatedGraph(raw))
  const link = graph.identities.links[federationBridgeIdentity("TEST_ONLY_MEMORY_READY")]!
  const allowedLocators = graph.plan.resources.map(resource => formatLocator(resource.locator))
  const report = await Effect.runPromise(observeProgram(graph.plan, { links: [link], allowedLocators }).pipe(Effect.provide(memoryResolvers)))
  assert.equal(report.status, "RESOLVES")
  const prepared = prepareHswmAdapterArguments({ plan: graph.plan, report, policy: policyFor(graph.plan, report, link),
    allowed_reads: [["test_only_reference", "resolves"]], now: fixedNowSeconds, revision: "TEST_ONLY_MEMORY_RESOLVER" })
  const pair = await projectHswmLocally(roots.hswmRoot!, prepared)
  assertProjectionPair(pair, "READY")
  t.diagnostic(JSON.stringify({ testOnly: true, resolver: "memory", authority: "NOT_GRANTED", status: (pair.native as { status: unknown }).status }))
})
