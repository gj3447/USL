/** Local semantic context planning. No transport, authorization, model or KG writes. */
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, contractText, freezeContract, uniqueContractIds } from "../contract-core.js"
import type { ResourceGraph } from "../integrations/resource-graph.js"
import type { DomainProfile } from "../domain-profile.js"

const iri = contractIri, text = contractText, hash = contractHash
const pointer = z.string().max(4096).regex(/^(?:\/(?:[^~]|~[01])*)*$/u)
export const contextPinSchema = z.strictObject({
  owner: iri, resource: iri, revision: text, sourceDigest: hash,
  selector: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("whole") }), z.strictObject({ kind: z.literal("json-pointer"), value: pointer })]),
  digest: hash, bytes: z.number().int().min(0).max(1024 * 1024),
})
const artifact = z.strictObject({ id: iri, pin: contextPinSchema, kind: z.enum(["original", "summary", "observation"]), derivedFrom: z.array(iri).max(128) })
export const agentContextModelSchema = z.strictObject({
  schema: z.literal("usl-agent-context-model/v1"), status: z.literal("LOCAL_PROPOSED"),
  agents: z.array(z.strictObject({ id: iri, owner: iri })).min(1).max(128),
  runs: z.array(z.strictObject({ id: iri, agent: iri, epoch: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })).min(1).max(256),
  schemas: z.array(z.strictObject({ id: iri, revision: text, digest: hash })).min(1).max(128),
  atoms: z.array(z.strictObject({ id: iri, schema: iri, nativeId: text, owner: iri, kind: z.enum(["atom", "relation", "transition"]) })).min(1).max(1024),
  coverage: z.array(z.strictObject({ id: iri, run: iri, atom: iri, role: z.enum(["responsible", "reads", "proposes"]) })).max(2048),
  contexts: z.array(artifact).max(256),
  index: z.array(z.strictObject({ id: iri, run: iri, atom: iri, context: iri })).max(2048),
  messages: z.array(z.strictObject({ id: iri, sender: iri, receiver: iri, taskId: iri, contextId: iri,
    action: text, state: text, result: text, contexts: z.array(iri).max(128) })).max(256),
})
export type AgentContextModel = z.infer<typeof agentContextModelSchema>
export type ContextPin = z.infer<typeof contextPinSchema>
export const contextPinKey = (pin: ContextPin): string => contractDigest(contextPinSchema.parse(contractSnapshot(pin)))

export const parseAgentContextModel = (input: unknown): AgentContextModel => {
  const model = agentContextModelSchema.parse(contractSnapshot(input))
  const all = [model.agents, model.runs, model.schemas, model.atoms, model.coverage, model.contexts, model.index, model.messages].flat()
  uniqueContractIds(all.map(entry => entry.id), "agent context identity")
  const byId = <T extends { id: string }>(values: T[]) => new Map(values.map(value => [value.id, value]))
  const agents = byId(model.agents), runs = byId(model.runs), schemas = byId(model.schemas), atoms = byId(model.atoms), contexts = byId(model.contexts)
  const requireRef = <T>(map: Map<string, T>, id: string, label: string): T => { const value = map.get(id); if (!value) throw new Error(`missing ${label}: ${id}`); return value }
  for (const run of model.runs) requireRef(agents, run.agent, "agent")
  uniqueContractIds(model.atoms.map(atom => JSON.stringify([atom.schema, atom.nativeId])), "schema-relative canonical atom")
  for (const atom of model.atoms) requireRef(schemas, atom.schema, "schema")
  for (const coverage of model.coverage) {
    const run = requireRef(runs, coverage.run, "run"), atom = requireRef(atoms, coverage.atom, "atom")
    if (coverage.role === "responsible" && agents.get(run.agent)!.owner !== atom.owner) throw new Error("responsibility owner mismatch")
  }
  for (const context of model.contexts) {
    uniqueContractIds(context.derivedFrom, "context derivation")
    if (context.kind === "summary" && context.derivedFrom.length === 0) throw new Error("summary requires source provenance")
    if (context.pin.selector.kind === "whole" && context.pin.sourceDigest !== context.pin.digest) throw new Error("whole-source digest mismatch")
    context.derivedFrom.forEach(id => requireRef(contexts, id, "derived context"))
  }
  const active = new Set<string>(), done = new Set<string>()
  const visit = (id: string) => {
    if (active.has(id)) throw new Error("context derivation cycle")
    if (done.has(id)) return
    active.add(id); contexts.get(id)!.derivedFrom.forEach(visit); active.delete(id); done.add(id)
  }
  model.contexts.forEach(context => visit(context.id))
  for (const entry of model.index) {
    requireRef(runs, entry.run, "index run"); requireRef(atoms, entry.atom, "index atom"); requireRef(contexts, entry.context, "index context")
  }
  for (const message of model.messages) {
    requireRef(runs, message.sender, "sender run"); requireRef(runs, message.receiver, "receiver run")
    uniqueContractIds(message.contexts, "message context")
    message.contexts.forEach(id => requireRef(contexts, id, "message context"))
  }
  return freezeContract(model)
}

/** Candidate cache claims are owner input, not evidence of authorization or comprehension. */
export const contextReceiptSchema = z.strictObject({ receiver: iri, epoch: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  taskId: iri, contextId: iri, pins: z.array(hash).max(256), expiresAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), revoked: z.boolean() })
export const planAgentContextDelta = (input: unknown, messageId: string, receipts: unknown, now: number) => {
  const model = parseAgentContextModel(input), message = model.messages.find(item => item.id === messageId)
  if (!message) throw new Error("unknown message")
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(now)
  const captured = z.array(contextReceiptSchema).max(256).parse(contractSnapshot(receipts))
  const receiver = model.runs.find(run => run.id === message.receiver)!
  const known = new Set(captured.filter(r => r.receiver === receiver.id && r.epoch === receiver.epoch && r.taskId === message.taskId && r.contextId === message.contextId && !r.revoked && now < r.expiresAt).flatMap(r => r.pins))
  const entries = message.contexts.map(id => { const context = model.contexts.find(c => c.id === id)!; return {
    context: id, kind: context.kind, derivedFrom: context.derivedFrom, pin: context.pin, pinKey: contextPinKey(context.pin) } })
  const reuse = entries.filter(entry => known.has(entry.pinKey)), send = entries.filter(entry => !known.has(entry.pinKey))
  return freezeContract({ schema: "usl-agent-context-delta/v1", status: "LOCAL_PLAN_ONLY", message,
    receiverEpoch: receiver.epoch, send, reuse,
    fullPayloadBytes: entries.reduce((sum, e) => sum + e.pin.bytes, 0), sendPayloadBytes: send.reduce((sum, e) => sum + e.pin.bytes, 0),
    authority: "NOT_GRANTED", receiptMeaning: "HOST_CACHE_CLAIM_REQUIRES_LIVE_RECHECK", modelComprehension: "NOT_EVALUATED" })
}

const vocab = "urn:usl:agent-context:"
const definitions = {
  run: { run: "Run", agent: "Agent" },
  canonical: { atom: "CanonicalReference", schema: "SchemaSnapshot" },
  coverage: { assignment: "Coverage", run: "Run", atom: "CanonicalReference" },
  index: { entry: "IndexEntry", run: "Run", atom: "CanonicalReference", context: "ContextArtifact" },
  derivation: { derived: "ContextArtifact", source: "ContextArtifact" },
  message: { message: "Message", sender: "Run", receiver: "Run" },
  requires: { message: "Message", context: "ContextArtifact" },
} as const
export const agentContextProfile: DomainProfile = freezeContract({ schema: "usl-domain-profile/v1", id: `${vocab}profile`, version: "1", closedMeanings: true,
  meanings: Object.entries(definitions).map(([name, roles]) => ({ id: `${vocab}${name}`, allowExtraRoles: false,
    roles: Object.entries(roles).map(([role, type]) => ({ role, required: true, types: [`${vocab}${type}`], metadata: [] })) })) })

/** Existing USL graph contract; resources retain distinct identities and named-role links. */
export const buildAgentContextGraph = (input: unknown): ResourceGraph => {
  const m = parseAgentContextModel(input), resources: ResourceGraph["resources"] = [], links: ResourceGraph["links"] = []
  const add = (values: readonly { id: string }[], type: string) => values.forEach(value => resources.push({ id: value.id, types: [`${vocab}${type}`],
    locator: `kg://agent-context-proposal/${encodeURIComponent(value.id)}`, metadata: { ...value, status: "LOCAL_PROPOSED", authority: "NOT_GRANTED" } }))
  add(m.agents, "Agent"); add(m.runs, "Run"); add(m.schemas, "SchemaSnapshot"); add(m.atoms, "CanonicalReference")
  add(m.coverage, "Coverage"); add(m.contexts, "ContextArtifact"); add(m.index, "IndexEntry"); add(m.messages, "Message")
  const link = (kind: keyof typeof definitions, key: string, roles: Record<string, string>) => links.push({ id: `${vocab}link:${kind}:${encodeURIComponent(key)}`, meaning: `${vocab}${kind}`,
    participants: Object.entries(roles).map(([role, resource]) => ({ role, resource })) })
  m.runs.forEach(r => link("run", r.id, { run: r.id, agent: r.agent }))
  m.atoms.forEach(a => link("canonical", a.id, { atom: a.id, schema: a.schema }))
  m.coverage.forEach(a => link("coverage", a.id, { assignment: a.id, run: a.run, atom: a.atom }))
  m.index.forEach(e => link("index", e.id, { entry: e.id, run: e.run, atom: e.atom, context: e.context }))
  m.contexts.forEach(c => c.derivedFrom.forEach(source => link("derivation", JSON.stringify([c.id, source]), { derived: c.id, source })))
  m.messages.forEach(msg => { link("message", msg.id, { message: msg.id, sender: msg.sender, receiver: msg.receiver }); msg.contexts.forEach(context => link("requires", JSON.stringify([msg.id, context]), { message: msg.id, context })) })
  return freezeContract({ schema: "usl-resource-graph/v1", resources, meanings: Object.keys(definitions).map(name => ({ id: `${vocab}${name}`, description: `Declared ${name} roles; local proposal, no access or execution authority.` })), links })
}
