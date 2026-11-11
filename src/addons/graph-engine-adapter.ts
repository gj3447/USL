/** CP18 owner-mediated execution. Descriptor matches are not authorization. */
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractDigest, contractHash, contractSnapshot, freezeContract } from "../contract-core.js"
import { graphEngineDescriptor, graphOwnerDescriptor, graphDatasetPinSchema, graphEngineLimitsSchema, graphEngineRequestSchema,
  graphOperationSchema, graphSnapshotDigest, isGraphWrite, parseGraphEngineData, parseGraphEngineValue,
  type GraphDatasetPin, type GraphEngineData, type GraphEngineDescriptor, type GraphEngineLimits, type GraphEngineRequest,
  type GraphEngineValue, type GraphOperation, type GraphOwnerDescriptor } from "./graph-engine-model.js"
export { graphEngineDescriptor, graphOwnerDescriptor, graphSnapshotDigest } from "./graph-engine-model.js"
export type { GraphDatasetPin, GraphEngineData, GraphEngineDescriptor, GraphEngineLimits, GraphEngineRequest, GraphEngineValue, GraphOperation, GraphOwnerDescriptor } from "./graph-engine-model.js"

export interface GraphCall {
  readonly request: GraphEngineRequest; readonly requestDigest: string; readonly bindingDigest: string
  readonly engineDigest: string; readonly ownerDigest: string; readonly capability: "READ" | "WRITE" | "RECONCILE"
  readonly resultScope: string; readonly deadlineUnixMs: number; readonly limits: GraphEngineLimits
}
export interface GraphEnginePort {
  readonly descriptor: GraphEngineDescriptor
  /** Must parse without executing the query or fetching its referenced resources. */
  readonly inspect: (call: GraphCall, signal: AbortSignal) => Promise<unknown>
  /** Work on the supplied snapshot. UPDATE produces a proposal; this call must never publish owner effects. */
  readonly evaluate: (call: GraphCall, plan: GraphEnginePlan, data: GraphEngineData, signal: AbortSignal) => Promise<unknown>
}
export interface GraphEngineOwner {
  readonly descriptor: GraphOwnerDescriptor
  /** Trusted owner code, separately registered; request data cannot supply this decision. */
  readonly authorize: (call: GraphCall, phase: "INSPECT" | "READ" | "DELIVER" | "COMMIT" | "RECONCILE", signal: AbortSignal) => Promise<unknown>
  readonly read: (call: GraphCall, signal: AbortSignal) => Promise<unknown>
  /** Must enforce authorization, deadline, operation identity and revision CAS atomically at the owner. */
  readonly commit?: (call: GraphCall, proposed: GraphEngineData, signal: AbortSignal) => Promise<unknown>
  readonly reconcile?: (call: GraphCall, signal: AbortSignal) => Promise<unknown>
}
const planSchema = z.strictObject({ status: z.literal("OK"), engineDigest: contractHash, requestDigest: contractHash,
  operation: graphOperationSchema, io: z.enum(["INLINE_ONLY", "OWNER_REGISTERED_TRANSPORT"]), cacheable: z.boolean(), cpuMs: z.number().finite().nonnegative() })
export type GraphEnginePlan = z.infer<typeof planSchema>
const errorSchema = z.strictObject({ status: z.literal("ERROR"), engineDigest: contractHash, requestDigest: contractHash,
  code: z.string().min(1).max(128), detail: z.string().max(2048), cpuMs: z.number().finite().nonnegative() })
const evaluatedSchema = z.strictObject({ status: z.literal("OK"), engineDigest: contractHash, requestDigest: contractHash,
  operation: graphOperationSchema, value: z.unknown(), cpuMs: z.number().finite().nonnegative() })
const authSchema = z.strictObject({ allowed: z.boolean(), ownerDigest: contractHash, bindingDigest: contractHash })
const snapshotSchema = z.strictObject({ ownerDigest: contractHash, pin: graphDatasetPinSchema, data: z.unknown() })
const effectSchema = z.strictObject({ status: z.enum(["COMMITTED", "CONFLICT", "UNKNOWN", "NOT_APPLIED"]),
  ownerDigest: contractHash, operationId: z.string(), requestDigest: contractHash, before: graphDatasetPinSchema, after: graphDatasetPinSchema.optional(), settled: z.boolean() })
export type GraphOwnerEffect = z.infer<typeof effectSchema>
export type GraphEngineResult = {
  readonly status: "OK" | "HOLD" | "ERROR" | "UNKNOWN" | "CONFLICT"
  readonly effect: "NONE" | "COMMITTED" | "UNKNOWN" | "NOT_APPLIED"
  readonly code: string; readonly value?: GraphEngineValue; readonly ownerEffect?: GraphOwnerEffect
  readonly receipt?: { readonly requestDigest: string; readonly bindingDigest: string; readonly engineDigest: string; readonly ownerDigest: string;
    readonly dataset: GraphDatasetPin; readonly cache: "HIT" | "MISS"; readonly executionRequestDigest: string; readonly cpuMs: number;
    readonly elapsedMs: number; readonly consistency: "PINNED_SNAPSHOT_NOT_LATEST_STATE"; readonly authority: "REGISTERED_OWNER_CALLBACK_ONLY" }
}
class Held extends Error { constructor(readonly code: string) { super(code) } }
function hold(code: string): never { throw new Held(code) }
function boundedSnapshot(value: unknown, maxBytes: number, code: string): unknown {
  try { return contractSnapshot(value, maxBytes) }
  catch (e) { if (e instanceof Error && e.message.includes("byte budget exceeded")) hold(code); throw e }
}
type Mutation = { call: GraphCall; state: "PREPARING" | "COMMITTED" | "UNKNOWN" | "REJECTED" | "NOT_APPLIED"; proposedDigest?: string; effect?: GraphOwnerEffect }
type CacheEntry = { value: GraphEngineValue; executionRequestDigest: string; resultScope: string; at: number }

function checkResultScopes(value: GraphEngineValue, data: GraphEngineData, shapes: GraphEngineRequest["shapes"], resultScope: string, resultDigest: string) {
  if (data.schema !== "usl-rdf-dataset/v1") return
  const identities = new Set<string>(), scopes = new Map<string, string>()
  for (const source of [data, ...(shapes ? [shapes] : [])]) {
    for (const binding of source.blankNodeScopes) {
      if (scopes.has(binding.scope) && scopes.get(binding.scope) !== binding.sourceDigest) hold("BLANK_SCOPE_COLLISION")
      scopes.set(binding.scope, binding.sourceDigest)
    }
    for (const t of [...source.graphs, ...source.quads.flatMap(q => [q.subject, q.object, q.graph])]) if (t.termType === "BlankNode") identities.add(JSON.stringify([t.scope, t.value]))
  }
  if (scopes.has(resultScope)) hold("RESULT_SCOPE_COLLISION")
  function visit(v: unknown): void {
    if (v === null || typeof v !== "object") return
    if (Array.isArray(v)) { v.forEach(visit); return }
    const o = v as Record<string, unknown>
    if (o.termType === "BlankNode" && o.scope !== resultScope && !identities.has(JSON.stringify([o.scope, o.value]))) hold("FOREIGN_BLANK_IDENTITY")
    if (Array.isArray(o.blankNodeScopes)) for (const binding of o.blankNodeScopes as { scope: string; sourceDigest: string }[]) {
      if (binding.sourceDigest !== (binding.scope === resultScope ? resultDigest : scopes.get(binding.scope))) hold("RESULT_SCOPE_PIN_MISMATCH")
    }
    Object.values(o).forEach(visit)
  }
  visit(value)
}

export function createGraphEngineAdapter(engineInput: GraphEnginePort, ownerInput: GraphEngineOwner, options: Partial<GraphEngineLimits> = {}) {
  const descriptor = graphEngineDescriptor(engineInput.descriptor), ownerDescriptor = graphOwnerDescriptor(ownerInput.descriptor)
  const engineDigest = contractDigest(descriptor), ownerDigest = contractDigest(ownerDescriptor), limits = graphEngineLimitsSchema.parse(options)
  const engine = { inspect: engineInput.inspect, evaluate: engineInput.evaluate }, owner = { authorize: ownerInput.authorize, read: ownerInput.read,
    commit: ownerInput.commit, reconcile: ownerInput.reconcile }
  const mutations = new Map<string, Mutation>(), uncertain = new Map<string, string>(), cache = new Map<string, CacheEntry>()
  const pending = new Map<Promise<unknown>, string>(), lifetime = new AbortController()
  const usage = { requests: 0, reservedTimeMs: 0, reservedCpuMs: 0, reservedInputBytes: 0, reservedOutputBytes: 0, actualCpuMs: 0, cacheHits: 0,
    reconciliations: 0, reservedReconciliationTimeMs: 0 }
  let busy = false
  function reserve() {
    if (usage.requests >= limits.maxRequests || usage.reservedTimeMs + limits.timeoutMs > limits.maxTotalTimeMs ||
        usage.reservedCpuMs + limits.maxCpuMs > limits.maxTotalCpuMs || usage.reservedInputBytes + 2 * limits.maxInputBytes > limits.maxTotalInputBytes ||
        usage.reservedOutputBytes + limits.maxOutputBytes > limits.maxTotalOutputBytes) hold("LIFETIME_BUDGET")
    usage.requests++; usage.reservedTimeMs += limits.timeoutMs; usage.reservedCpuMs += limits.maxCpuMs
    usage.reservedInputBytes += 2 * limits.maxInputBytes; usage.reservedOutputBytes += limits.maxOutputBytes
  }
  function reserveReconciliation() {
    // A finite pool per adapter, never renewed by a new operation ID or failure.
    // These calls only query an existing effect; they cannot execute or commit.
    if (usage.reconciliations >= limits.maxReconciliations) hold("RECONCILIATION_BUDGET")
    usage.reconciliations++; usage.reservedReconciliationTimeMs += limits.timeoutMs
  }
  async function bounded<T>(phase: string, fn: (signal: AbortSignal) => Promise<T>, end: number, signal?: AbortSignal): Promise<T> {
    if (lifetime.signal.aborted) hold("REVOKED")
    if (signal?.aborted) hold("ABORTED")
    const remaining = Math.floor(end - performance.now()); if (remaining <= 0) hold("TIMEOUT")
    const controller = new AbortController(), combined = AbortSignal.any([lifetime.signal, controller.signal, ...(signal ? [signal] : [])])
    const promise = Promise.resolve().then(() => { if (combined.aborted) hold(signal?.aborted ? "ABORTED" : "TIMEOUT"); return fn(combined) })
    pending.set(promise, phase); void promise.finally(() => pending.delete(promise)).catch(() => {})
    let timer: NodeJS.Timeout | undefined, onAbort: (() => void) | undefined
    try {
      const result = await Promise.race([promise, new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(new Held(lifetime.signal.aborted ? "REVOKED" : signal?.aborted ? "ABORTED" : "TIMEOUT"))
        combined.addEventListener("abort", onAbort, { once: true }); timer = setTimeout(() => controller.abort(), remaining)
        if (combined.aborted) onAbort()
      })])
      if (performance.now() >= end) hold("TIMEOUT")
      return result
    } finally { if (timer) clearTimeout(timer); if (onAbort) combined.removeEventListener("abort", onAbort) }
  }
  async function authorize(call: GraphCall, phase: Parameters<GraphEngineOwner["authorize"]>[1], end: number, signal?: AbortSignal) {
    const grant = authSchema.parse(contractSnapshot(await bounded("AUTHORIZE", s => owner.authorize(call, phase, s), end, signal), 8192))
    if (!grant.allowed || grant.ownerDigest !== ownerDigest || grant.bindingDigest !== call.bindingDigest) hold("OWNER_AUTHORIZATION_DENIED")
  }
  function effect(raw: unknown, item: Mutation): GraphOwnerEffect {
    const e = effectSchema.parse(contractSnapshot(raw, 16384))
    if (e.ownerDigest !== ownerDigest || e.operationId !== item.call.request.id || e.requestDigest !== item.call.requestDigest ||
        contractDigest(e.before) !== contractDigest(item.call.request.dataset)) hold("OWNER_EFFECT_BINDING_MISMATCH")
    if (e.settled !== (e.status !== "UNKNOWN")) hold("OWNER_EFFECT_NOT_SETTLED")
    if (e.status === "COMMITTED" && (!e.after || e.after.datasetId !== e.before.datasetId || e.after.ownerNamespace !== e.before.ownerNamespace ||
        e.after.revision === e.before.revision || e.after.stateDigest !== item.proposedDigest)) hold("OWNER_EFFECT_POSTCONDITION_MISMATCH")
    if (e.status !== "COMMITTED" && e.after) hold("UNEXPECTED_OWNER_POSTSTATE")
    return e
  }
  return Object.freeze({ descriptor, ownerDescriptor, engineDigest, ownerDigest, usage: () => Object.freeze({ ...usage,
    totalRequests: usage.requests + usage.reconciliations, totalReservedTimeMs: usage.reservedTimeMs + usage.reservedReconciliationTimeMs }),
    revoke() { lifetime.abort(); cache.clear() },
    async execute(input: unknown, signal?: AbortSignal): Promise<GraphEngineResult> {
      let call: GraphCall | undefined, mutation: Mutation | undefined, commitStarted = false, committed: GraphOwnerEffect | undefined
      const start = performance.now(), end = start + limits.timeoutMs
      if (busy || pending.size) return { status: "HOLD", effect: "NONE", code: "BUSY" }
      busy = true
      try {
        reserve()
        const request = graphEngineRequestSchema.parse(boundedSnapshot(input, limits.maxInputBytes, "INPUT_LIMIT"))
        if (request.shapes) request.shapes = parseGraphEngineData(request.shapes, "RDF", limits.maxInputBytes, limits.maxItems) as NonNullable<GraphEngineRequest["shapes"]>
        if (request.engineDigest !== engineDigest || request.ownerDigest !== ownerDigest || request.dataset.ownerNamespace !== ownerDescriptor.namespace) hold("OWNER_OR_ENGINE_PIN_MISMATCH")
        if (!descriptor.operations.includes(request.operation) || !ownerDescriptor.operations.includes(request.operation)) hold("OPERATION_UNSUPPORTED")
        const write = isGraphWrite(request.operation)
        if (write && (!owner.commit || ownerDescriptor.updateContract !== "ATOMIC_REVISION_CAS_AND_OPERATION_ID")) hold("OWNER_WRITE_CONTRACT_MISSING")
        if (write && uncertain.has(request.dataset.datasetId)) hold("DATASET_HAS_UNKNOWN_EFFECT")
        const requestDigest = contractDigest(request)
        if (mutations.has(request.id)) hold(mutations.get(request.id)!.call.requestDigest === requestDigest ? "MUTATION_REPLAY_NOT_EXECUTED" : "OPERATION_ID_CONFLICT")
        const { id: _id, cache: _cache, ...meaning } = request, bindingDigest = contractDigest(meaning)
        call = freezeContract({ request, requestDigest, bindingDigest, engineDigest, ownerDigest, capability: write ? "WRITE" : "READ",
          resultScope: request.id + ":result", deadlineUnixMs: Date.now() + Math.max(0, Math.floor(end - performance.now())), limits: { ...limits } })
        if (write) { mutation = { call, state: "PREPARING" }; mutations.set(request.id, mutation) }
        await authorize(call, "INSPECT", end, signal)
        const inspected = boundedSnapshot(await bounded("INSPECT", s => engine.inspect(call!, s), end, signal), limits.maxOutputBytes, "OUTPUT_LIMIT")
        const inspectedError = errorSchema.safeParse(inspected)
        if (inspectedError.success) {
          if (inspectedError.data.engineDigest !== engineDigest || inspectedError.data.requestDigest !== requestDigest) hold("ENGINE_BINDING_MISMATCH")
          usage.actualCpuMs += inspectedError.data.cpuMs
          if (inspectedError.data.cpuMs > limits.maxCpuMs) hold("CPU_LIMIT")
          await authorize(call, "DELIVER", end, signal)
          return { status: "ERROR", effect: "NONE", code: inspectedError.data.code }
        }
        const plan = freezeContract(planSchema.parse(inspected))
        if (plan.engineDigest !== engineDigest || plan.requestDigest !== requestDigest || plan.operation !== request.operation || plan.io !== descriptor.io) hold("ENGINE_PLAN_MISMATCH")
        let cpuMs = plan.cpuMs; usage.actualCpuMs += plan.cpuMs
        if (cpuMs > limits.maxCpuMs) hold("CPU_LIMIT")
        await authorize(call, "READ", end, signal)
        const snapshot = snapshotSchema.parse(boundedSnapshot(await bounded("READ", s => owner.read(call!, s), end, signal), limits.maxInputBytes, "INPUT_LIMIT"))
        if (snapshot.ownerDigest !== ownerDigest || contractDigest(snapshot.pin) !== contractDigest(request.dataset)) hold("DATASET_PIN_MISMATCH")
        const data = freezeContract(parseGraphEngineData(snapshot.data, descriptor.model, limits.maxInputBytes, limits.maxItems))
        if (graphSnapshotDigest(data) !== request.dataset.stateDigest) hold("DATASET_BYTES_CHANGED")
        if (request.graph && data.schema === "usl-rdf-dataset/v1" && !data.graphs.some(g => contractDigest(g) === contractDigest(request.graph))) hold("GRAPH_SCOPE_NOT_AVAILABLE")
        const cached = !write && request.cache === "ALLOW" && plan.cacheable ? cache.get(bindingDigest) : undefined
        const hit = cached && performance.now() - cached.at <= limits.cacheTtlMs ? cached : undefined
        let value: GraphEngineValue, executionRequestDigest = requestDigest
        if (hit) { value = parseGraphEngineValue(hit.value, request.operation, descriptor.model, limits.maxOutputBytes, limits.maxItems); executionRequestDigest = hit.executionRequestDigest; usage.cacheHits++ }
        else {
          const remainingCpuMs = Math.floor(limits.maxCpuMs - cpuMs)
          if (remainingCpuMs < 1) hold("CPU_LIMIT")
          const engineCall = freezeContract({ ...call, limits: { ...limits, maxCpuMs: remainingCpuMs } })
          const evaluated = boundedSnapshot(await bounded("EVALUATE", s => engine.evaluate(engineCall, plan, structuredClone(data), s), end, signal), limits.maxOutputBytes, "OUTPUT_LIMIT")
          const error = errorSchema.safeParse(evaluated)
          if (error.success) {
            if (error.data.engineDigest !== engineDigest || error.data.requestDigest !== requestDigest) hold("ENGINE_BINDING_MISMATCH")
            usage.actualCpuMs += error.data.cpuMs
            if (cpuMs + error.data.cpuMs > limits.maxCpuMs) hold("CPU_LIMIT")
            await authorize(call, "DELIVER", end, signal)
            return { status: "ERROR", effect: "NONE", code: error.data.code }
          }
          const result = evaluatedSchema.parse(evaluated)
          if (result.engineDigest !== engineDigest || result.requestDigest !== requestDigest || result.operation !== request.operation) hold("ENGINE_BINDING_MISMATCH")
          cpuMs += result.cpuMs; usage.actualCpuMs += result.cpuMs
          if (cpuMs > limits.maxCpuMs) hold("CPU_LIMIT")
          value = parseGraphEngineValue(result.value, request.operation, descriptor.model, limits.maxOutputBytes, limits.maxItems)
        }
        checkResultScopes(value, data, request.shapes, hit?.resultScope ?? call.resultScope, executionRequestDigest)
        if (mutation) {
          if (value.kind !== "UPDATE") hold("UPDATE_PROPOSAL_MISSING")
          const proposed = freezeContract(parseGraphEngineData(value.dataset, descriptor.model, limits.maxInputBytes, limits.maxItems))
          mutation.proposedDigest = graphSnapshotDigest(proposed)
          await authorize(call, "COMMIT", end, signal)
          const raw = await bounded("COMMIT", s => { commitStarted = true; return owner.commit!(call!, proposed, s) }, end, signal)
          const applied = effect(raw, mutation); mutation.effect = applied
          if (applied.status === "UNKNOWN") { mutation.state = "UNKNOWN"; uncertain.set(request.dataset.datasetId, request.id); return { status: "UNKNOWN", effect: "UNKNOWN", code: "OWNER_EFFECT_UNKNOWN" } }
          if (applied.status !== "COMMITTED") { mutation.state = "NOT_APPLIED"; return { status: applied.status === "CONFLICT" ? "CONFLICT" : "HOLD", effect: "NOT_APPLIED", code: applied.status, ownerEffect: applied } }
          mutation.state = "COMMITTED"; committed = applied; cache.clear()
        }
        await authorize(call, "DELIVER", end, signal)
        const result: GraphEngineResult = { status: "OK", effect: committed ? "COMMITTED" : "NONE", code: "OK", value,
          ...(committed ? { ownerEffect: committed } : {}), receipt: { requestDigest, bindingDigest, engineDigest, ownerDigest, dataset: request.dataset,
            cache: hit ? "HIT" : "MISS", executionRequestDigest, cpuMs, elapsedMs: performance.now() - start,
            consistency: "PINNED_SNAPSHOT_NOT_LATEST_STATE", authority: "REGISTERED_OWNER_CALLBACK_ONLY" } }
        if (Buffer.byteLength(JSON.stringify(result)) > limits.maxOutputBytes) hold("OUTPUT_LIMIT")
        if (performance.now() >= end) hold("TIMEOUT")
        if (!write && !hit && request.cache === "ALLOW" && plan.cacheable && limits.cacheEntries > 0) {
          if (cache.size >= limits.cacheEntries) cache.delete(cache.keys().next().value!)
          cache.set(bindingDigest, { value, executionRequestDigest, resultScope: call.resultScope, at: performance.now() })
        }
        return freezeContract(result)
      } catch (e) {
        if (mutation && commitStarted && !committed) { mutation.state = "UNKNOWN"; uncertain.set(mutation.call.request.dataset.datasetId, mutation.call.request.id); return { status: "UNKNOWN", effect: "UNKNOWN", code: e instanceof Held ? e.code : "OWNER_EFFECT_UNVERIFIED" } }
        if (mutation && mutation.state === "PREPARING") mutation.state = "REJECTED"
        return { status: "HOLD", effect: committed ? "COMMITTED" : "NONE", code: e instanceof Held ? e.code : "INVALID_OR_UNAVAILABLE", ...(committed ? { ownerEffect: committed } : {}) }
      } finally { if (mutation?.state === "PREPARING") mutation.state = "REJECTED"; busy = false }
    },
    async reconcile(operationId: string, signal?: AbortSignal): Promise<GraphEngineResult> {
      const item = mutations.get(operationId), end = performance.now() + limits.timeoutMs
      if (busy || [...pending.values()].some(p => p !== "COMMIT")) return { status: "HOLD", effect: "UNKNOWN", code: "BUSY" }
      if (!item || item.state !== "UNKNOWN" || !owner.reconcile) return { status: "HOLD", effect: "NONE", code: "NO_RECONCILABLE_OPERATION" }
      busy = true
      try {
        const query = freezeContract({ ...item.call, capability: "RECONCILE" as const, deadlineUnixMs: Date.now() + Math.max(0, Math.floor(end - performance.now())) })
        reserveReconciliation(); await authorize(query, "RECONCILE", end, signal)
        const observed = effect(await bounded("RECONCILE", s => owner.reconcile!(query, s), end, signal), item)
        if (observed.status === "UNKNOWN") return { status: "UNKNOWN", effect: "UNKNOWN", code: "OWNER_EFFECT_UNKNOWN" }
        item.state = observed.status === "COMMITTED" ? "COMMITTED" : "NOT_APPLIED"; item.effect = observed; uncertain.delete(item.call.request.dataset.datasetId); cache.clear()
        return { status: observed.status === "CONFLICT" ? "CONFLICT" : "OK", effect: observed.status === "COMMITTED" ? "COMMITTED" : "NOT_APPLIED", code: "OWNER_RECORD_CONFIRMED", ownerEffect: observed }
      } catch (e) { return { status: "UNKNOWN", effect: "UNKNOWN", code: e instanceof Held ? e.code : "OWNER_RECONCILIATION_UNAVAILABLE" } }
      finally { busy = false }
    },
  })
}
