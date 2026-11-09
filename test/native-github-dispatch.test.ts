import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { digestSource } from "../src/language/digest.js"
import { createNativeProfileSnapshot } from "../src/addons/native-profile.js"
import { nativeHostBindingDigest } from "../src/addons/native-profile-runtime.js"
import { deliverNativeRequiredSources } from "../src/addons/native-delivery.js"
import { prepareNativeDispatch, executeNativeDispatch } from "../src/addons/native-dispatch.js"
import { createNativeAgentSession, runNativeAgentTurn } from "../src/addons/native-agent.js"
import { nativeDispatchFixture } from "./native-dispatch-fixture.js"
import { githubProfileFixture } from "./native-github-profile-fixture.js"

async function fixture(t: TestContext) {
  const fx = await nativeDispatchFixture(t), github = githubProfileFixture({ owner: fx.snapshot.manifest.ownerNamespace })
  const graph = JSON.parse(fx.context.graph); graph.resources.push(...JSON.parse(github.graph).resources)
  fx.context.graph = JSON.stringify(graph)
  const environment = { ...(fx.context.environment as Record<string, unknown>), githubPolicies: github.environment.githubPolicies }; fx.context.environment = environment
  const manifest = { ...fx.snapshot.manifest, graphDigest: digestSource(fx.context.graph), bindings: { schema: "usl-resource-bindings/v1",
    resources: [...fx.snapshot.manifest.bindings.resources, ...github.manifest.bindings.resources] }, selections: [...fx.snapshot.manifest.selections, ...github.manifest.selections] }
  const current = await fx.store.read(), snapshot = createNativeProfileSnapshot(manifest, current.generation + 1, nativeHostBindingDigest(environment))
  assert.equal((await fx.store.activate(current.digest, snapshot)).status, "COMMITTED")
  const registered = [github.host], host = { ...fx.host, githubHosts: registered }
  const read = async () => ({ bytes: await readFile(join(fx.workspace, "rule.json")), revision: "r1" })
  const delivery = (invocationId: string) => deliverNativeRequiredSources(snapshot, invocationId, { ...host.registration, read, deliver: async r => ({
    snapshotDigest: r.snapshotDigest, invocationId: r.invocationId, sourceId: r.source.id, loaderId: host.registration.loaderId, targetId: host.registration.targetId,
    deliveredDigest: "sha256:" + createHash("sha256").update(r.bytes).digest("hex"), deliveredBytes: r.bytes.byteLength }) })
  return { ...fx, github, host, registered, snapshot, read, delivery }
}

test("P07/P09: registered GitHub profile facts gate actual local CLI dispatch and cannot authorize a second effect", async t => {
  const fx = await fixture(t), input = fx.input("github"), delivered = await fx.delivery(input.invocationId)
  assert.equal((await prepareNativeDispatch({ ...fx.host, githubHosts: [] }, input, delivered)).report.status, "HOLD")
  assert.equal(fx.github.calls.length, 0)
  const prepared = await prepareNativeDispatch(fx.host, input, delivered)
  assert.equal(prepared.report.status, "READY", JSON.stringify(prepared.report))
  const result = await executeNativeDispatch(prepared); assert.equal(result.report.status, "SUCCEEDED", JSON.stringify(result.report))
  assert.ok(fx.github.calls.length >= 9); assert.equal(await readFile(fx.marker, "utf8"), "ran\n")
  assert.equal((await executeNativeDispatch(prepared)).report.status, "HOLD"); assert.equal(await readFile(fx.marker, "utf8"), "ran\n")
})

test("P07/P09: PR drift or host revocation after preparation prevents every CLI effect", async t => {
  for (const change of ["drift", "revoke"] as const) {
    const fx = await fixture(t), input = fx.input(change), prepared = await prepareNativeDispatch(fx.host, input, await fx.delivery(input.invocationId))
    assert.equal(prepared.report.status, "READY")
    if (change === "drift") fx.github.actual.state = "closed"; else fx.github.host.revoke()
    const result = await executeNativeDispatch(prepared)
    assert.equal(result.report.status, "HOLD"); assert.ok(result.report.reasons.includes("NATIVE_OBSERVATION_CHANGED"))
    await assert.rejects(readFile(fx.marker), /ENOENT/u)
  }
})

test("P07/P09: dispatch captures host registry before async owner reads and rejects copied handles", async t => {
  const fx = await fixture(t), input = fx.input("capture"), delivered = await fx.delivery(input.invocationId)
  const pending = prepareNativeDispatch(fx.host, input, delivered); fx.registered.length = 0
  assert.equal((await pending).report.status, "READY")
  const copied = await prepareNativeDispatch({ ...fx.host, githubHosts: [{ ...fx.github.host }] }, fx.input("copied"), delivered)
  assert.equal(copied.report.status, "HOLD"); await assert.rejects(readFile(fx.marker), /ENOENT/u)
})

test("P07/P10: owner agent session retains registered GitHub gates while a mock model proposes one local action", async t => {
  const fx = await fixture(t), config = JSON.parse(await readFile(fx.host.registration.cli.configFile, "utf8"))
  const session = createNativeAgentSession({ harnessId: "urn:test:github-agent:harness", dispatch: fx.host, tool: config.actions[0].descriptor,
    instructionOrder: fx.snapshot.manifest.requiredSources.map(s => s.id), read: fx.read,
    model: { id: fx.host.registration.targetId, complete: async () => ({ kind: "tool", name: "usl_action", arguments: { requested: true } }) },
  }, { sessionId: "urn:test:github-agent:session" })
  fx.registered.length = 0
  const { request: _, ...ids } = fx.input("agent"), result = await runNativeAgentTurn(session, { ...ids, prompt: "run the registered fixture action" })
  assert.equal(result.report.status, "COMPLETED", JSON.stringify(result.report)); assert.equal(await readFile(fx.marker, "utf8"), "ran\n")
  assert.ok(fx.github.calls.length >= 9)
})
