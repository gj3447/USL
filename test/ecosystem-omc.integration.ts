/** Opt-in owner-function integration; excluded from the default *.test.ts suite. */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { test } from "node:test"
import { Either } from "effect"
import { contractDigest } from "../src/contract-core.js"
import { inspectResourceBinding } from "../src/binding-inspection.js"
import { bindOmcPlacementGraph, captureOmcPlacementCurrent, resolveOmcPlacement, type OmcPlacementExpectation } from "../src/integrations/omc-placement.js"
import { adaptResourceGraph, type ResourceGraph } from "../src/integrations/resource-graph.js"
import { temporary } from "./fixtures.js"
import { writeFile } from "node:fs/promises"

const sourceDigest = (raw: string) => `sha256:${createHash("sha256").update(raw).digest("hex")}`
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
const omcSemanticDigest = (graph: ResourceGraph) => {
  const semantic = structuredClone(graph)
  for (const resource of semantic.resources) delete (resource as { locator?: string }).locator
  return sourceDigest(JSON.stringify(canonical(semantic)))
}
const helper = join(process.cwd(), "test", "helpers", "ecosystem-omc.py")
const omcRoot = process.env.USL_ECOSYSTEM_OMC_ROOT

const bridgeGraph = (): ResourceGraph => ({ schema: "usl-resource-graph/v1", resources: [
  { id: "tgf:selected:fixture", types: ["urn:usl:federation:SelectedSource"], locator: "file://fixture/tgf-selected-source.json",
    metadata: { ownerArtifact: "omc:artifact:fixture", selectionScope: "TEST_FIXTURE_ONLY" } },
  { id: "omc:artifact:fixture", types: ["urn:omc:placement:Artifact"], locator: "file://fixture/omc-artifact.json",
    metadata: { owner: "OMC", registration: "TEST_FIXTURE_ONLY" } },
], meanings: [{ id: "federatesSelection", description: "A TGF-selected source names one registered OMC artifact." }],
  links: [{ id: "tgf-to-omc-fixture", meaning: "federatesSelection", participants: [
    { role: "selected_source", resource: "tgf:selected:fixture" }, { role: "owner_artifact", resource: "omc:artifact:fixture" },
  ], metadata: { executionAuthority: "NOT_CONNECTED" } }],
  provenance: { sources: ["tgf:selected:fixture"], activity: "omc:artifact:fixture" },
})

const run = (input: string) => new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
  const child = spawn("python3", ["-B", helper], { shell: false, stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } })
  const stdout: Buffer[] = [], stderr: Buffer[] = []
  let stdoutBytes = 0, stderrBytes = 0, settled = false
  const stop = (error: Error) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    child.stdout.pause(); child.stderr.pause()
    child.kill("SIGKILL")
    reject(error)
  }
  const accept = (target: Buffer[], chunk: Buffer, stream: "stdout" | "stderr") => {
    const next = (stream === "stdout" ? stdoutBytes : stderrBytes) + chunk.byteLength
    if (next > 32 * 1024) return stop(new Error(`OMC helper ${stream} exceeds test bound`))
    if (stream === "stdout") stdoutBytes = next
    else stderrBytes = next
    target.push(chunk)
  }
  const timer = setTimeout(() => stop(new Error("OMC helper timed out")), 15_000)
  child.stdout.on("data", (chunk: Buffer) => { if (!settled) accept(stdout, chunk, "stdout") })
  child.stderr.on("data", (chunk: Buffer) => { if (!settled) accept(stderr, chunk, "stderr") })
  child.stdin.on("error", error => stop(error instanceof Error ? error : new Error("OMC helper stdin failed")))
  child.on("error", error => stop(error instanceof Error ? error : new Error("OMC helper spawn failed")))
  child.on("close", code => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    const result = { stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") }
    if (code === 0) return resolve(result)
    reject(Object.assign(new Error(`OMC helper exited ${code}`), result))
  })
  child.stdin.end(input)
})

const refusal = (error: unknown) => {
  assert.ok(error instanceof Error)
  const stderr = (error as Error & { stderr?: unknown }).stderr
  assert.equal(typeof stderr, "string")
  if (typeof stderr !== "string") throw new Error("OMC helper rejection lacks stderr")
  return JSON.parse(stderr) as { status: string; executionAuthority: string; reason: string }
}

const invoke = async (mode: "ready" | "stale" | "config-tamper" | "unregistered" | "semantic-mutation" | "current-export", raw = JSON.stringify(bridgeGraph())) => {
  assert.ok(omcRoot, "USL_ECOSYSTEM_OMC_ROOT must name the OMC checkout")
  const adapted = Either.getOrThrowWith(adaptResourceGraph(raw, { namespace: "usl.ecosystem.omc.fixture" }), error => error)
  assert.equal(adapted.source.digest, sourceDigest(raw), "USL must validate the bridge before the owner function runs")
  const input = { schema: "usl-ecosystem-omc-readonly-input/1", omcRoot, bridgeRaw: raw, now: 1005,
    expected: { sourceDigest: adapted.source.digest }, mode }
  return run(JSON.stringify(input))
}

test("actual OMC exporter digest is consumed by USL without a byte or access claim", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 10_000,
}, async t => {
  const output = JSON.parse((await invoke("current-export")).stdout) as {
    schema: string; status: string; executionAuthority: string; graph: ResourceGraph; payload: string
    current: unknown; expected: OmcPlacementExpectation
  }
  assert.equal(output.schema, "usl-ecosystem-omc-readonly-result/1")
  assert.equal(output.status, "CURRENT_EXPORT_TEST_FIXTURE_ONLY")
  assert.equal(output.executionAuthority, "NOT_CONNECTED")
  assert.equal(contractDigest(output.current), output.expected.exportDigest, "Python OMC canonical digest must match USL")
  const captured = captureOmcPlacementCurrent(output.current, output.expected)
  assert.equal(captured.current.semanticDigest, omcSemanticDigest(output.graph))
  const root = await temporary(t)
  await writeFile(join(root, "memory.txt"), output.payload)
  const selected = { resource: "omc:artifact:fixture", representation: "fixture_rep" }
  const resolved = await resolveOmcPlacement(output.current, output.expected, selected, { workspaces: { portable: root } })
  assert.equal(resolved.placementReceipt.contentVerification, "NOT_PERFORMED")
  assert.equal(resolved.placementReceipt.access, "NOT_GRANTED")
  const observation = await inspectResourceBinding(captured.bindings, selected, { workspaces: { portable: root }, maxBytes: 1024 })
  assert.equal(observation.content.pinStatus, "MATCH")
  const rebound = await bindOmcPlacementGraph(JSON.stringify(output.graph), output.current, output.expected, [selected], { workspaces: { portable: root } })
  assert.deepEqual(rebound.graph.links, output.graph.links)
  assert.deepEqual(rebound.graph.meanings, output.graph.meanings)
  assert.equal(rebound.graph.resources.find(resource => resource.id === selected.resource)?.id, selected.resource)
})

test("USL federation selection reaches real OMC planning only in a fixture and retains provenance", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 10_000,
}, async () => {
  assert.ok(omcRoot)
  const result = JSON.parse((await invoke("ready")).stdout)
  assert.equal(result.schema, "usl-ecosystem-omc-readonly-result/1")
  assert.equal(result.status, "READY_TEST_FIXTURE_ONLY")
  assert.equal(result.executionAuthority, "NOT_CONNECTED")
  assert.equal(result.selectedSource, "tgf:selected:fixture")
  assert.equal(result.ownerArtifact, "omc:artifact:fixture")
  assert.equal(result.planSummary.status, "READY")
  assert.equal(result.planSummary.placementCount, 1)
  assert.equal(result.planSummary.sourceRetained, true)
  assert.equal(result.planSummary.spaceReclaimBytes, 0)
  assert.equal(result.planSummary.aiAuthority, "CANDIDATE_SELECTION_ONLY")
  assert.match(result.sourceDigest, /^sha256:[0-9a-f]{64}$/)
  assert.match(result.semanticDigest, /^sha256:[0-9a-f]{64}$/)
  assert.match(result.planDigest, /^sha256:[0-9a-f]{64}$/)
  assert.equal(result.semanticDigest, omcSemanticDigest(bridgeGraph()))
})

test("OMC planner refuses stale, config-tampered and unregistered federation inputs", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 10_000,
}, async () => {
  for (const mode of ["stale", "config-tamper", "unregistered"] as const) {
    await assert.rejects(invoke(mode), error => {
      const value = refusal(error)
      assert.equal(value.status, "REFUSED")
      assert.equal(value.executionAuthority, "NOT_CONNECTED")
      return true
    })
  }
})

test("OMC invariant refuses semantic mutation even when the USL bridge remains well formed", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 10_000,
}, async () => {
  await assert.rejects(invoke("semantic-mutation"), error => {
    const value = refusal(error)
    assert.equal(value.status, "REFUSED")
    assert.match(value.reason, /Semantic graph changed/)
    return true
  })
})

test("bridge graph content changes alter the OMC semantic digest", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 10_000,
}, async () => {
  const changed = bridgeGraph()
  changed.links[0]!.metadata = { executionAuthority: "NOT_CONNECTED", provenance: "changed" }
  const base = JSON.parse((await invoke("ready")).stdout)
  const result = JSON.parse((await invoke("ready", JSON.stringify(changed))).stdout)
  assert.notEqual(result.semanticDigest, base.semanticDigest)
  assert.equal(result.semanticDigest, omcSemanticDigest(changed))
})
