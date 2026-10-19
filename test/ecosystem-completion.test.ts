import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { Either } from "effect"
import { checkResourceGraphProfile, type DomainProfile } from "../src/domain-profile.js"
import { adaptResourceGraph, parseResourceGraph, type ResourceGraph } from "../src/integrations/resource-graph.js"
import { agentContext } from "../src/language/navigation.js"

const prefix = "urn:usl:ecosystem-completion:"
const source = new URL("../research/ecosystem-completion/plan.graph.json", import.meta.url)
const contracts = {
  derivedFrom: { requirement: "Requirement", source: "UserRequest" },
  realizes: { work: "WorkItem", requirement: "Requirement" },
  verifiedBy: { work: "WorkItem", test: "Acceptance" },
  dependsOn: { work: "WorkItem", prerequisite: "WorkItem" },
  gatedBy: { work: "WorkItem", gate: "Gate" },
  groundedIn: { work: "WorkItem", artifact: "Evidence" },
  observedBy: { work: "WorkItem", artifact: "Evidence" },
} as const
const profile: DomainProfile = { schema: "usl-domain-profile/v1", id: prefix + "profile", version: "1", closedMeanings: true,
  meanings: Object.entries(contracts).map(([id, roles]) => ({ id, allowExtraRoles: false,
    roles: Object.entries(roles).map(([role, type]) => ({ role, required: true, types: [prefix + type],
      metadata: [{ key: "authorityClass", equals: type === "UserRequest" ? "USER_PRIMARY" : "SECONDARY_AI" }] })) })) }
const role = (edge: ResourceGraph["links"][number], name: string) => edge.participants.find(p => p.role === name)?.resource
const sha256 = /^[a-f0-9]{64}$/
const commit = /^[a-f0-9]{40}$/
const requiredEvidence: Record<string, string> = {
  T01: "managed-admission", T02: "nfs-regression", T03: "hswm-check", T04: "hoh-model",
  T05: "hoh-learning", T06: "omc-transfer", T07: "correlated-canary", T08: "regression-suite",
  T09: "storage-workspace-completion",
}
const instant = (value: unknown) => {
  assert.equal(typeof value, "string", "missing observation timestamp")
  assert.match(value as string, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/, "invalid observation timestamp")
  const ms = Date.parse(value as string)
  assert.ok(Number.isFinite(ms), "invalid observation date")
  return ms
}
const validate = (graph: ResourceGraph) => {
  assert.equal(checkResourceGraphProfile(graph, profile).status, "CONFORMS", "typed role contract")
  const resources = new Map(graph.resources.map(r => [r.id, r]))
  const rows = (type: string) => graph.resources.filter(r => r.types.includes(prefix + type))
  const recordedAt = instant(resources.get(prefix + "request:2026-10-18")?.metadata?.recordedAt)
  const targets = (work: string, meaning: string, target: string) => graph.links.filter(l => l.meaning === meaning && role(l, "work") === work).map(l => role(l, target)!)
  const signatures = graph.links.map(l => JSON.stringify([l.meaning, [...l.participants].sort((a, b) => a.role.localeCompare(b.role))]))
  assert.equal(new Set(signatures).size, signatures.length, "duplicate semantic edge")
  for (const criterion of rows("Acceptance")) {
    assert.equal(graph.links.filter(l => l.meaning === "verifiedBy" && role(l, "test") === criterion.id).length, 1, "orphan/shared criterion")
  }
  for (const requirement of rows("Requirement")) {
    assert.equal(graph.links.filter(l => l.meaning === "derivedFrom" && role(l, "requirement") === requirement.id).length, 1)
    assert.ok(graph.links.some(l => l.meaning === "realizes" && role(l, "requirement") === requirement.id), "uncovered requirement")
  }
  const active = new Set<string>(), done = new Set<string>()
  const visit = (id: string) => {
    assert.ok(!active.has(id), "cyclic prerequisites")
    if (done.has(id)) return
    active.add(id)
    targets(id, "dependsOn", "prerequisite").forEach(visit)
    active.delete(id); done.add(id)
  }
  for (const work of rows("WorkItem")) {
    visit(work.id)
    assert.ok(["PLANNED", "IN_PROGRESS", "BLOCKED", "VERIFIED"].includes(String(work.metadata?.status)), "invalid work status")
    assert.ok(targets(work.id, "realizes", "requirement").length > 0, "task lacks requirement")
    const criteria = targets(work.id, "verifiedBy", "test")
    assert.equal(criteria.length, 1, "task needs one explicit criterion")
    assert.equal(criteria[0], work.id.replace(":workitem:", ":acceptance:"), "criterion belongs to another task")
    if (work.metadata?.status !== "VERIFIED") continue
    // T01–T08 keep their original historical boundary. A later follow-up has
    // its own explicit verification record; it cannot rewrite that snapshot.
    const verificationRecordedAt = work.id === prefix + "workitem:T09"
      ? instant(work.metadata.verificationRecordedAt) : recordedAt
    assert.equal(resources.get(criteria[0]!)?.metadata?.status, "PASS", "completion needs criterion PASS")
    const required = requiredEvidence[work.id.slice((prefix + "workitem:").length)]
    assert.ok(required, "unknown work evidence contract")
    assert.ok(targets(work.id, "observedBy", "artifact").includes(prefix + "evidence:" + required), "required evidence is not attached to this work")
    const evidence = targets(work.id, "observedBy", "artifact").map(id => resources.get(id)!)
    const matching = evidence.filter(e => e.metadata?.status === "PASS" && e.metadata?.scope === work.metadata?.lane)
    assert.ok(matching.length > 0, "completion lacks current scoped evidence")
    for (const e of matching) {
      const m = e.metadata!
      assert.equal(m.owner, work.metadata?.owner, "evidence belongs to another owner")
      assert.equal(m.kind, "COMMAND_OBSERVATION", "planning claim is not execution evidence")
      assert.ok(typeof m.command === "string" && m.command.length > 10, "missing execution command")
      assert.match(String(m.revision), commit, "missing exact source revision")
      assert.match(String(m.resultSha256), sha256, "missing result digest")
      assert.ok(instant(m.observedAt) <= verificationRecordedAt, "future execution evidence")
    }
    for (const id of targets(work.id, "dependsOn", "prerequisite")) assert.equal(resources.get(id)?.metadata?.status, "VERIFIED", "unfinished prerequisite")
    for (const id of targets(work.id, "gatedBy", "gate")) {
      const gate = resources.get(id)?.metadata
      assert.equal(gate?.status, "SATISFIED", "missing owner gate")
      assert.equal(gate?.owner, work.metadata?.owner, "wrong gate owner")
      assert.equal(gate?.scope, "RECORDED_EXECUTION_ONLY", "historical gate cannot grant future access")
      assert.ok(instant(gate?.checkedAt) <= recordedAt, "future gate check")
      for (const e of matching) {
        assert.ok(instant(e.metadata?.observedAt) >= instant(gate?.checkedAt), "observation predates its gate check")
        if (gate?.expiresAt !== undefined) {
          assert.equal(gate.revokedAtExecution, false, "revoked execution gate")
          assert.ok(instant(e.metadata?.observedAt) < instant(gate.expiresAt), "observation is outside its gate window")
        }
      }
    }
  }
  const liveGate = resources.get(prefix + "gate:G01")?.metadata
  if (liveGate?.status === "SATISFIED") {
    assert.equal(liveGate.revokedAtExecution, false, "revoked execution gate")
    assert.ok(instant(liveGate.expiresAt) > instant(liveGate.checkedAt), "expired execution gate")
  }
  const model = resources.get(prefix + "evidence:hoh-model")?.metadata
  const learning = resources.get(prefix + "evidence:hoh-learning")?.metadata
  if (model && learning) {
    for (const key of ["runId", "resultSha256", "imageDigest", "nativeRevision"]) assert.equal(model[key], learning[key], "unrelated model and learning runs")
    assert.match(String(model.nativeRevision), commit)
    assert.match(String(model.imageDigest), /^sha256:[a-f0-9]{64}$/)
  }
  const move = resources.get(prefix + "evidence:omc-transfer")?.metadata
  if (move && model) {
    assert.equal(move.upstreamResultSha256, model.resultSha256, "relocation lacks the same HOH result")
    assert.match(String(move.payloadSha256), sha256)
  }
  const correlated = resources.get(prefix + "evidence:correlated-canary")?.metadata
  if (correlated) {
    const projection = correlated.projection
    assert.ok(projection && typeof projection === "object" && !Array.isArray(projection), "missing correlated observation")
    assert.equal(projection.upstreamResultSha256, model?.resultSha256)
    assert.equal(projection.omcResultSha256, move?.resultSha256)
    assert.equal(projection.payloadSha256, move?.payloadSha256)
    assert.equal(projection.resolverStatus, "PASS")
    assert.equal(projection.semanticBefore, projection.semanticAfter)
    assert.match(String(projection.semanticAfter), /^sha256:[a-f0-9]{64}$/)
    const canonical = JSON.stringify(Object.fromEntries(Object.keys(projection).sort().map(key => [key, projection[key]])))
    assert.equal(correlated.resultSha256, createHash("sha256").update(canonical).digest("hex"), "changed correlated observation")
  }
}
const read = async () => Either.getOrThrow(parseResourceGraph(await readFile(source, "utf8")))

test("ecosystem completion graph answers which owner work and checks close each requested operational gap", async () => {
  const graph = await read()
  validate(graph)
  const adapted = Either.getOrThrow(adaptResourceGraph(JSON.stringify(graph), { namespace: "usl.ecosystem.completion", profile }))
  const run = (from: string, to: string) => Either.getOrThrow(agentContext(adapted.plan, {
    focus: adapted.identities.resources[prefix + from]!, target: adapted.identities.resources[prefix + to]!, maxHops: 2,
  }))
  for (const [requirement, work] of [["R03", "T04"], ["R04", "T05"], ["R05", "T06"], ["R06", "T07"]]) {
    const context = run("requirement:" + requirement, "acceptance:" + work)
    assert.equal(context.target?.status, "FOUND")
    assert.equal(context.target?.path?.steps.length, 2)
    const middle = context.target?.path?.steps[0]?.to
    assert.equal(middle, adapted.identities.resources[prefix + "workitem:" + work])
  }
  assert.equal(run("workitem:T07", "workitem:T05").target?.status, "FOUND")
})

test("graph rejects forged completion, authority/role reversal, missing evidence and cyclic dependencies", async () => {
  const graph = await read()
  const mutate = (change: (copy: ResourceGraph) => void) => { const copy = structuredClone(graph); change(copy); assert.throws(() => validate(copy)) }
  mutate(copy => {
    const task = copy.resources.find(r => r.id === prefix + "workitem:T07")!
    task.metadata = { ...task.metadata, status: "VERIFIED" }
    copy.links = copy.links.filter(l => !(l.meaning === "observedBy" && role(l, "work") === task.id))
  })
  mutate(copy => {
    const edge = copy.links.find(l => l.meaning === "realizes")!
    const [a, b] = edge.participants
    edge.participants = [{ ...a!, resource: b!.resource }, { ...b!, resource: a!.resource }]
  })
  mutate(copy => {
    const requirement = copy.resources.find(r => r.id === prefix + "requirement:R01")!
    requirement.metadata = { ...requirement.metadata, authorityClass: "USER_PRIMARY" }
  })
  mutate(copy => copy.links.push({ id: prefix + "bad-cycle", meaning: "dependsOn", participants: [
    { role: "work", resource: prefix + "workitem:T01" }, { role: "prerequisite", resource: prefix + "workitem:T08" },
  ] }))
  mutate(copy => {
    const edge = copy.links.find(l => l.meaning === "verifiedBy")!
    edge.participants.find(p => p.role === "test")!.resource = prefix + "acceptance:T04"
  })
  const changeMetadata = (id: string, patch: NonNullable<ResourceGraph["resources"][number]["metadata"]>) => mutate(copy => {
    const row = copy.resources.find(r => r.id === prefix + id)!
    row.metadata = { ...row.metadata, ...patch }
  })
  changeMetadata("evidence:hoh-model", { owner: "different-owner" })
  changeMetadata("evidence:hoh-model", { revision: "x", resultSha256: "x" })
  changeMetadata("evidence:hoh-model", { observedAt: "unknown" })
  changeMetadata("evidence:hoh-model", { kind: "PLANNED" })
  changeMetadata("evidence:hoh-learning", { runId: "unrelated" })
  changeMetadata("evidence:omc-transfer", { upstreamResultSha256: "0".repeat(64) })
  changeMetadata("gate:G01", { owner: "different-owner" })
  changeMetadata("gate:G01", { revokedAtExecution: true })
  changeMetadata("gate:G01", { expiresAt: "2020-01-01T00:00:00Z" })
  changeMetadata("evidence:correlated-canary", { resultSha256: "0".repeat(64) })
  changeMetadata("workitem:T09", { verificationRecordedAt: "2020-01-01T00:00:00Z" })
  mutate(copy => {
    copy.links = copy.links.filter(l => !(l.meaning === "observedBy" && role(l, "work") === prefix + "workitem:T09"))
  })
  mutate(copy => {
    const canonical = copy.resources.find(r => r.id === prefix + "evidence:hoh-model")!
    const replacement = { ...structuredClone(canonical), id: canonical.id + ":unbound" }
    copy.resources.push(replacement)
    const edge = copy.links.find(l => l.meaning === "observedBy" && role(l, "work") === prefix + "workitem:T04")!
    edge.participants.find(p => p.role === "artifact")!.resource = replacement.id
  })
  mutate(copy => {
    copy.resources.find(r => r.id === prefix + "request:2026-10-18")!.metadata!.recordedAt = "2030-01-01T00:00:00Z"
    copy.resources.find(r => r.id === prefix + "evidence:hoh-model")!.metadata!.observedAt = "2026-11-14T00:00:00Z"
  })
  mutate(copy => copy.links.push({ ...structuredClone(copy.links[0]!), id: prefix + "duplicate-edge" }))
})
