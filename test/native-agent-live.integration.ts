/** Explicit opt-in only; excluded from npm test's *.test.ts glob. One synthetic model request. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { parseCapability } from "../src/capabilities.js"
import { createNativeAgentSession, runNativeAgentTurn, type NativeAgentCompletion } from "../src/addons/native-agent.js"
import { createNativeAgentChatModel, NativeAgentHttpError } from "../src/addons/native-agent-http.js"
import { nativeDispatchFixture } from "./native-dispatch-fixture.js"

test("live native agent accepts one real tool proposal and dispatches the synthetic local action once", {
  skip: process.env.USL_LIVE_SYNTHETIC_PROBE !== "1", timeout: 75_000,
}, async t => {
  const endpoint = process.env.USL_LIVE_MODEL_ENDPOINT, modelName = process.env.USL_LIVE_MODEL
  assert.ok(endpoint && modelName, "explicit owner endpoint and model are required")
  const model = createNativeAgentChatModel({ id: "urn:test:live-agent:model", endpoint, model: modelName,
    allowHttp: process.env.USL_LIVE_ALLOW_HTTP === "1", maxTokens: 1024, timeoutMs: 45_000,
    maxRequestBytes: 16_384, maxResponseBytes: 65_536 })
  const fixture = await nativeDispatchFixture(t, { inputSchema: { type: "object", required: ["probe"],
    properties: { probe: { const: "usl-compatibility" } }, additionalProperties: false } })
  const config: { actions: { descriptor: unknown }[] } = JSON.parse(await readFile(fixture.host.registration.cli.configFile, "utf8"))
  const tool = parseCapability(config.actions[0]?.descriptor)
  let calls = 0, completion: NativeAgentCompletion | undefined, modelError: string | undefined
  const session = createNativeAgentSession({ harnessId: "urn:test:live-agent:harness", dispatch: fixture.host, tool,
    model: { ...model, complete: async request => {
      calls++; assert.equal(calls, 1, "no retry or second inference")
      assert.equal(request.messages[1]?.content, '{"rule":"required selected source"}\n')
      try { completion = await model.complete(request); return completion }
      catch (error) { modelError = error instanceof NativeAgentHttpError ? error.code : "UNCLASSIFIED_MODEL_ERROR"; throw error }
    } },
    read: async () => ({ bytes: await readFile(`${fixture.workspace}/rule.json`), revision: "r1" }),
    instructionOrder: fixture.snapshot.manifest.requiredSources.map(source => source.id), modelTimeoutMs: 50_000,
  }, { sessionId: "urn:test:live-agent:session" })
  const input = { invocationId: "urn:test:live-agent:invocation", admissionId: "urn:test:live-agent:admission", attemptId: "urn:test:live-agent:attempt",
    prompt: 'Call usl_action exactly once with {"probe":"usl-compatibility"}. Do not answer in plain text. This is an isolated synthetic compatibility test; the registered tool only writes a temporary local test marker.' }
  const result = await runNativeAgentTurn(session, input)
  const marker = await readFile(fixture.marker, "utf8").catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error })
  t.diagnostic(JSON.stringify({ observedAt: new Date().toISOString(), modelRequests: calls, modelError: modelError ?? null,
    completionKind: completion?.kind ?? null, status: result.report.status, reasons: result.report.reasons,
    dispatchStatus: result.dispatch?.report.status ?? null, markerWrites: marker === null ? 0 : marker.split("\n").filter(Boolean).length,
    instructionChainDigest: result.report.instructionChainDigest, modelRequestDigest: result.report.modelRequestDigest,
    modelResponseDigest: result.report.modelResponseDigest, admissionDigest: result.report.admissionDigest,
    effectDigest: result.report.effectDigest, cliReceiptDigest: result.report.cliReceiptDigest }))
  assert.equal(calls, 1)
  if (result.dispatch?.report.status !== "SUCCEEDED") assert.equal(marker, null, "unsuccessful proposal must not create the marker")
  assert.equal(completion?.kind, "tool", `real tool call required; ${modelError ?? result.report.status}`)
  assert.ok(completion?.kind === "tool")
  assert.equal(completion.name, "usl_action")
  assert.deepEqual(completion.arguments, { probe: "usl-compatibility" })
  assert.equal(result.report.status, "COMPLETED")
  assert.equal(result.dispatch?.report.status, "SUCCEEDED")
  assert.equal(marker, "ran\n")
  assert.ok(result.report.modelRequestDigest && result.report.modelResponseDigest && result.report.admissionDigest && result.report.effectDigest && result.report.cliReceiptDigest)
  const replay = await runNativeAgentTurn(session, input)
  assert.equal(replay.report.status, "HOLD")
  assert.ok(replay.report.reasons.includes("AGENT_INVOCATION_REUSED"))
  assert.equal(calls, 1)
  assert.equal(await readFile(fixture.marker, "utf8"), "ran\n")
  t.diagnostic(JSON.stringify({ expectedArgumentsMatched: true, replayStatus: replay.report.status,
    replayReasons: replay.report.reasons, modelRequestsAfterReplay: calls, markerWritesAfterReplay: 1 }))
})
