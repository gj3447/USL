import { contractDigest } from "../src/contract-core.js"
import { graphEngineDescriptor, graphOwnerDescriptor, graphSnapshotDigest, type GraphCall, type GraphDatasetPin, type GraphEngineData,
  type GraphEngineOwner, type GraphEnginePort, type GraphEngineRequest, type GraphOperation, type GraphOwnerEffect } from "../src/addons/graph-engine-adapter.js"
import type { RdfDataset, RdfQuad } from "../src/addons/standard-interchange.js"

export const N = (value: string) => ({ termType: "NamedNode", value } as const)
export const L = (value: string, datatype = "http://www.w3.org/2001/XMLSchema#string", language = "") => ({ termType: "Literal", value, datatype, language } as const)
export const D = { termType: "DefaultGraph", value: "" } as const
export const B = (value: string, scope = "urn:fixture:blank-scope") => ({ termType: "BlankNode", value, scope } as const)
export const Q = (subject: RdfQuad["subject"], predicate: string, object: RdfQuad["object"], graph: RdfQuad["graph"] = D): RdfQuad => ({ subject, predicate: N(predicate), object, graph })
export function data(quads: RdfQuad[] = [Q(N("urn:s"), "urn:p", L("01", "http://www.w3.org/2001/XMLSchema#integer"))]): RdfDataset {
  const graphs = new Map([[JSON.stringify(D), D as RdfQuad["graph"]]]), scopes = new Set<string>()
  for (const q of quads) { graphs.set(JSON.stringify(q.graph), q.graph); for (const t of [q.subject, q.object, q.graph]) if (t.termType === "BlankNode") scopes.add(t.scope) }
  return { schema: "usl-rdf-dataset/v1", quads, graphs: [...graphs.values()], blankNodeScopes: [...scopes].map(scope => ({ scope, sourceDigest: contractDigest({ scope }) })) }
}
const operations: GraphOperation[] = ["ASK", "SELECT", "CONSTRUCT", "DESCRIBE", "VALIDATE", "RDFS", "OWL_RL", "UPDATE"]
export function memoryOwner(initial: GraphEngineData = data()) {
  const descriptor = graphOwnerDescriptor({ schema: "usl-graph-owner/v1", id: "urn:fixture:owner", namespace: "urn:fixture:namespace", version: "memory1",
    scopeDigest: contractDigest({ scope: "fixture-only" }), operations: initial.schema === "usl-domain-lpg/v1" ? ["GQL_QUERY", "GQL_UPDATE"] : operations, durability: "PROCESS_LOCAL", updateContract: "ATOMIC_REVISION_CAS_AND_OPERATION_ID" })
  const ownerDigest = contractDigest(descriptor)
  let current = structuredClone(initial), revision = 0
  const pin = (): GraphDatasetPin => ({ ownerNamespace: descriptor.namespace, datasetId: "urn:fixture:dataset", revision: "r" + revision, stateDigest: graphSnapshotDigest(current) })
  const state = { readable: true, writable: true, revoked: false, reads: 0, commits: 0, authorizations: [] as string[], loseReply: false, conflict: false }
  const journal = new Map<string, GraphOwnerEffect>()
  const owner: GraphEngineOwner = {
    descriptor,
    async authorize(call, phase) { state.authorizations.push(phase); return { allowed: !state.revoked && call.request.dataset.datasetId === pin().datasetId &&
      (call.capability === "WRITE" ? state.writable : state.readable), ownerDigest, bindingDigest: call.bindingDigest } },
    async read() { state.reads++; return { ownerDigest, pin: pin(), data: structuredClone(current) } },
    async commit(call, proposed, signal) {
      state.commits++
      if (signal.aborted || state.revoked || !state.writable || Date.now() >= call.deadlineUnixMs) throw new Error("owner not authorized")
      if (journal.has(call.request.id)) return journal.get(call.request.id)
      const before = call.request.dataset
      if (state.conflict || contractDigest(pin()) !== contractDigest(before)) return { status: "CONFLICT", ownerDigest, operationId: call.request.id, requestDigest: call.requestDigest, before, settled: true }
      current = structuredClone(proposed); revision++
      const result: GraphOwnerEffect = { status: "COMMITTED", ownerDigest, operationId: call.request.id, requestDigest: call.requestDigest, before, after: pin(), settled: true }
      journal.set(call.request.id, result)
      if (state.loseReply) throw new Error("reply lost after actual fixture effect")
      return result
    },
    async reconcile(call) { return journal.get(call.request.id) ?? { status: "UNKNOWN", ownerDigest, operationId: call.request.id, requestDigest: call.requestDigest, before: call.request.dataset, settled: false } },
  }
  return { owner, state, pin, value: () => structuredClone(current), replace(next: GraphEngineData) { current = structuredClone(next); revision++ } }
}
export function fakeEngine() {
  const descriptor = graphEngineDescriptor({ schema: "usl-graph-engine/v1", id: "urn:fixture:engine", version: "1", profile: "urn:fixture:profile", model: "RDF",
    implementationDigest: contractDigest({ code: "fixture" }), operations, settings: {}, io: "INLINE_ONLY", resourceControl: "OWNER_ENFORCES_PROCESS_LIMITS" })
  const digest = contractDigest(descriptor), state = { inspections: 0, evaluations: 0, actualEngineDigest: digest, cpuMs: 1,
    actualOperation: undefined as GraphOperation | undefined, error: false, value: undefined as unknown }
  const port: GraphEnginePort = { descriptor,
    async inspect(call) { state.inspections++; return { status: "OK", engineDigest: state.actualEngineDigest, requestDigest: call.requestDigest,
      operation: state.actualOperation ?? call.request.operation, io: "INLINE_ONLY", cacheable: true, cpuMs: state.cpuMs } },
    async evaluate(call, _plan, input) { state.evaluations++; return state.error ? { status: "ERROR", engineDigest: state.actualEngineDigest, requestDigest: call.requestDigest, code: "QUERY_ERROR", detail: "fixture", cpuMs: state.cpuMs } :
      { status: "OK", engineDigest: state.actualEngineDigest, requestDigest: call.requestDigest, operation: call.request.operation,
        value: state.value ?? (call.request.operation === "UPDATE" ? { kind: "UPDATE", dataset: input } : { kind: "BOOLEAN", value: true }), cpuMs: state.cpuMs } },
  }
  return { port, state }
}
export function request(engine: GraphEnginePort, owner: ReturnType<typeof memoryOwner>, id = "urn:fixture:request", operation: GraphOperation = "ASK", extra: Partial<GraphEngineRequest> = {}): GraphEngineRequest {
  return { schema: "usl-graph-engine-request/v1", id, engineDigest: contractDigest(engine.descriptor), ownerDigest: contractDigest(owner.owner.descriptor),
    dataset: owner.pin(), operation, query: "ASK { ?s ?p ?o }", cache: "BYPASS", ...extra }
}
