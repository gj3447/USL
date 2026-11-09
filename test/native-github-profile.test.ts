import assert from "node:assert/strict"
import { test } from "node:test"
import { setImmediate as tick } from "node:timers/promises"
import { join } from "node:path"
import { temporary } from "./fixtures.js"
import { contractDigest } from "../src/contract-core.js"
import { captureNativeGithubProfileHosts } from "../src/addons/native-github-profile.js"
import { openNativeProfileStore } from "../src/addons/native-profile-store.js"
import { nativeHostBindingDigest, parseNativeProfileEnvironment, prepareNativeProfileObservation, recheckNativeProfileObservation, switchNativeProfile } from "../src/addons/native-profile-runtime.js"
import { githubProfileFixture } from "./native-github-profile-fixture.js"

test("P07 profile: selected GitHub facts participate in prepare/recheck without raw-source or local-object claims", async () => {
  const fx = githubProfileFixture(), p = await prepareNativeProfileObservation(fx.graph, fx.snapshot(), fx.environment, 16, [fx.host])
  assert.equal(p.report.status, "PASS"); assert.equal(p.report.authority, "NOT_GRANTED"); assert.equal(fx.calls.length, 3)
  assert.equal((await recheckNativeProfileObservation(p)).digest, p.report.digest); assert.equal(fx.calls.length, 6)
  assert.equal(p.compilation?.graph.resources[0]?.id, fx.resource)
  await assert.rejects(recheckNativeProfileObservation(structuredClone(p)), /not prepared/u)
})

test("P07 profile: missing or copied registered host cannot authorize metadata-selected API calls", async () => {
  const fx = githubProfileFixture()
  const held = await prepareNativeProfileObservation(fx.graph, fx.snapshot(), fx.environment)
  assert.deepEqual(held.report.reasons, ["GITHUB_OWNER_UNAVAILABLE"]); assert.equal(fx.calls.length, 0)
  assert.throws(() => captureNativeGithubProfileHosts([{ ...fx.host }]), /unregistered/u)
  assert.throws(() => captureNativeGithubProfileHosts([fx.host, fx.host]), /duplicate/u)
})

test("P07 profile: owner namespace, representation, URL and independent host pins are checked before API access", async () => {
  for (const change of [{ representation: "different" }, { url: "https://github.com/other/repository/pull/7" },
    { request: { ...githubProfileFixture().request, scopeDigest: contractDigest("other") } }]) {
    const fx = githubProfileFixture(), environment = { ...fx.environment, githubPolicies: [{ ...fx.environment.githubPolicies[0]!, ...change }] }
    assert.equal((await prepareNativeProfileObservation(fx.graph, fx.snapshot(fx.manifest, environment), environment, 16, [fx.host])).report.status, "HOLD")
    assert.equal(fx.calls.length, 0)
  }
  const fx = githubProfileFixture(), manifest = { ...fx.manifest, ownerNamespace: "urn:other:owner" }
  assert.equal((await prepareNativeProfileObservation(fx.graph, fx.snapshot(manifest), fx.environment, 16, [fx.host])).report.status, "HOLD"); assert.equal(fx.calls.length, 0)
})

test("P07 profile: API facts cannot satisfy required-source bytes or representation raw digest", async () => {
  const fx = githubProfileFixture(), digest = contractDigest("source")
  for (const manifest of [{ ...fx.manifest, requiredSources: [{ id: "urn:test:source", resource: fx.resource, representation: fx.representation, selector: { kind: "whole" }, revision: "v1", digest, bytes: 1 }] },
    { ...fx.manifest, bindings: { ...fx.manifest.bindings, resources: [{ id: fx.resource, representations: [{ ...fx.manifest.bindings.resources[0]!.representations[0]!, digest }] }] } }]) {
    const p = await prepareNativeProfileObservation(fx.graph, fx.snapshot(manifest), fx.environment, 16, [fx.host])
    assert.deepEqual(p.report.reasons, ["GITHUB_SOURCE_BYTES_NOT_AVAILABLE"])
  }
  assert.equal(fx.calls.length, 0)
})

test("P07 profile: stale fact digest, PR state drift and host revocation block use of prepared observations", async () => {
  const fx = githubProfileFixture(), environment = { ...fx.environment, githubPolicies: [{ ...fx.environment.githubPolicies[0]!, expectedObservationDigest: contractDigest("stale") }] }
  assert.deepEqual((await prepareNativeProfileObservation(fx.graph, fx.snapshot(fx.manifest, environment), environment, 16, [fx.host])).report.reasons, ["GITHUB_OBSERVATION_HELD"])
  const p = await prepareNativeProfileObservation(fx.graph, fx.snapshot(), fx.environment, 16, [fx.host]); fx.actual.state = "closed"
  assert.deepEqual((await recheckNativeProfileObservation(p)).reasons, ["NATIVE_RECHECK_HELD"])
  fx.actual.state = "open"; const p2 = await prepareNativeProfileObservation(fx.graph, fx.snapshot(), fx.environment, 16, [fx.host]), before = fx.calls.length
  fx.host.revoke(); assert.equal((await recheckNativeProfileObservation(p2)).status, "HOLD"); assert.equal(fx.calls.length, before)
})

test("P07 profile: registry containers and environment are captured before awaiting native compilation", async () => {
  const fx = githubProfileFixture(), registered = [fx.host], pending = prepareNativeProfileObservation(fx.graph, fx.snapshot(), fx.environment, 16, registered)
  registered.length = 0; fx.environment.githubPolicies[0]!.request.number = 999
  assert.equal((await pending).report.status, "PASS"); assert.equal(fx.calls.length, 3)
})

test("P07 profile: existing environment pins stay byte-compatible; multiple policy owners cannot claim one resource", () => {
  const existing = { workspaces: {}, checkouts: {}, checkoutPolicies: [], httpPolicies: [] }
  assert.deepEqual(parseNativeProfileEnvironment(existing), existing); assert.equal(nativeHostBindingDigest(existing), contractDigest(existing))
  const fx = githubProfileFixture(), p = fx.environment.githubPolicies[0]!
  assert.throws(() => parseNativeProfileEnvironment({ ...fx.environment, githubPolicies: [p, p] }), /duplicate/u)
  assert.throws(() => parseNativeProfileEnvironment({ ...fx.environment, httpPolicies: [{ resource: fx.resource, representation: fx.representation, url: fx.url, allowedUrls: [fx.url], scopeDigest: contractDigest("http") }] }), /conflicts/u)
})

test("P07 profile: unapproved revision, owner timeout, and revocation during a query prevent profile readiness", async () => {
  const fx = githubProfileFixture(), environment = { ...fx.environment, githubPolicies: [{ ...fx.environment.githubPolicies[0]!, request: { ...fx.request, number: 999 } }] }
  assert.equal((await prepareNativeProfileObservation(fx.graph, fx.snapshot(fx.manifest, environment), environment, 16, [fx.host])).report.status, "HOLD"); assert.equal(fx.calls.length, 0)
  for (const revoke of [false, true]) {
    const slow = githubProfileFixture({ policy: { timeoutMs: 10 }, ports: { fetch: async () => new Promise(() => {}) } })
    const pending = prepareNativeProfileObservation(slow.graph, slow.snapshot(), slow.environment, 16, [slow.host]); await tick(); if (revoke) slow.host.revoke()
    assert.equal((await pending).report.status, "HOLD"); assert.equal(slow.calls.length, 1)
  }
})

test("P07 profile: actual owner store activation preserves graph identity and rejects stale or revoked switches", async t => {
  const fx = githubProfileFixture(), directory = join(await temporary(t), "store")
  const store = await openNativeProfileStore({ directory, ownerNamespace: fx.manifest.ownerNamespace, initialSnapshot: fx.snapshot() })
  const state = await store.read(), input = { expectedStateDigest: state.digest, graph: fx.graph, manifest: fx.manifest, environment: fx.environment }
  assert.equal((await switchNativeProfile(store, input)).status, "HOLD"); assert.equal((await store.read()).digest, state.digest)
  const result = await switchNativeProfile(store, input, [fx.host]); assert.equal(result.status, "COMMITTED"); assert.equal(fx.calls.length, 6)
  assert.equal((await store.read()).active?.manifest.graphDigest, fx.manifest.graphDigest)
  assert.equal((await switchNativeProfile(store, input, [fx.host])).status, "CONFLICT"); assert.equal(fx.calls.length, 6)
  fx.host.revoke(); const next = await store.read()
  assert.equal((await switchNativeProfile(store, { ...input, expectedStateDigest: next.digest }, [fx.host])).status, "HOLD"); assert.equal((await store.read()).digest, next.digest)
})

test("P07 profile: concurrent local store writers use existing CAS and do not imply an atomic API snapshot", async t => {
  const fx = githubProfileFixture(), store = await openNativeProfileStore({ directory: join(await temporary(t), "store"), ownerNamespace: fx.manifest.ownerNamespace, initialSnapshot: fx.snapshot() })
  const input = { expectedStateDigest: (await store.read()).digest, graph: fx.graph, manifest: fx.manifest, environment: fx.environment }
  const results = await Promise.all([switchNativeProfile(store, input, [fx.host]), switchNativeProfile(store, input, [fx.host])])
  assert.equal(results.filter(r => r.status === "COMMITTED").length, 1); assert.equal((await store.read()).generation, 2)
  const first = results.find(r => r.status === "COMMITTED")!; if (first.status === "COMMITTED") assert.equal(first.consistency, "READ_ONLY_OBSERVATIONS_THEN_OWNER_CAS")
})
