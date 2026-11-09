/** CP12: closed revision histories, process-local author leases and conflict-preserving merge. */
import { createHash, randomUUID } from "node:crypto"
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { portableResourceIdentitySchema } from "./portable-transfer.js"

const META = 4 * 1024 * 1024, MAX_PAYLOAD = 1024 * 1024
const id = contractIri.max(512), hash = contractHash
const label = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/u)
const mediaType = z.string().max(128).regex(/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u)
const integer = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1)
const resourceSchema = portableResourceIdentitySchema
const referenceSchema = z.strictObject({ id, digest: hash })
const selectorSchema = z.strictObject({ role: label, mediaType })
const representationSchema = z.strictObject({ id, ...selectorSchema.shape, byteDigest: hash, bytes: z.number().int().min(0).max(MAX_PAYLOAD) })
const payloadSchema = z.strictObject({ digest: hash, bytes: z.number().int().min(0).max(MAX_PAYLOAD), base64: z.string().max(Math.ceil(MAX_PAYLOAD / 3) * 4) })
const policyBody = z.strictObject({ schema: z.literal("usl-revision-merge-policy/v1"), id, version: integer,
  mode: z.enum(["PRESERVE_CONFLICTS", "SELECT_REPRESENTATION", "GROW_ONLY_STRING_SET"]), selector: selectorSchema.nullable() })
const policySchema = policyBody.extend({ digest: hash })
export type RevisionMergePolicy = Readonly<z.infer<typeof policySchema>>
const mergeSchema = z.strictObject({ policy: policySchema, inputs: z.array(referenceSchema).min(2).max(64), chosenRevision: id.nullable(),
  scope: z.literal("SELECTED_REPRESENTATION_ONLY"), planDigest: hash })
const revisionBody = z.strictObject({ schema: z.literal("usl-revision-record/v1"), id, resource: resourceSchema, epoch: integer,
  actor: z.strictObject({ id, incarnation: id, writerId: id, counter: integer }), operationId: id,
  parents: z.array(id).max(64), kind: z.enum(["CONTENT", "TOMBSTONE"]), representations: z.array(representationSchema).max(16),
  sources: z.array(id).max(64), declaredAt: z.iso.datetime({ offset: false }).nullable(), merge: mergeSchema.nullable(),
  derivedFrom: z.array(z.strictObject({ resource: resourceSchema, revision: referenceSchema })).max(16) })
const revisionSchema = revisionBody.extend({ digest: hash })
export type RevisionRecord = Readonly<z.infer<typeof revisionSchema>>
export type RevisionPayload = Readonly<z.infer<typeof payloadSchema>>
const historyBody = z.strictObject({ schema: z.literal("usl-revision-history/v1"), ownerNamespace: id, epoch: integer,
  revisions: z.array(z.unknown()).max(4096), payloads: z.array(z.unknown()).max(4096) })
const historySchema = historyBody.extend({ digest: hash })
export interface RevisionHistory {
  readonly schema: "usl-revision-history/v1"; readonly ownerNamespace: string; readonly epoch: number
  readonly revisions: readonly RevisionRecord[]; readonly payloads: readonly RevisionPayload[]; readonly digest: string
}
const limitsSchema = z.strictObject({ maxRevisions: z.number().int().min(1).max(4096).default(1024),
  maxWriters: z.number().int().min(1).max(4096).default(128),
  maxPayloadBytes: z.number().int().min(0).max(2 * MAX_PAYLOAD).default(2 * MAX_PAYLOAD),
  maxEdges: z.number().int().min(1).max(65_536).default(8192), maxDepth: z.number().int().min(1).max(1024).default(256),
  maxSteps: z.number().int().min(1).max(2_000_000).default(250_000) })
type Limits = z.infer<typeof limitsSchema>
export class RevisionMergeError extends Error {
  constructor(readonly code: string, message = code) { super(message); this.name = "RevisionMergeError" }
}
function fail(code: string): never { throw new RevisionMergeError(code) }
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const resourceKey = (r: z.infer<typeof resourceSchema>) => JSON.stringify([r.ownerNamespace, r.nativeId])
const ref = (r: RevisionRecord) => ({ id: r.id, digest: r.digest })
const referenceKey = (r: { id: string; digest: string }) => JSON.stringify([r.id, r.digest])
const sortRefs = <T extends { id: string; digest: string }>(rows: readonly T[]) => [...rows].sort((a, b) => compare(a.id, b.id) || compare(a.digest, b.digest))
function unique(values: readonly string[], code: string) { if (new Set(values).size !== values.length) fail(code) }
const bytesHash = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex")

export function createRevisionPayload(bytes: Uint8Array): RevisionPayload {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_PAYLOAD) fail("PAYLOAD_LIMIT")
  const copy = Buffer.from(bytes)
  return freezeContract({ digest: bytesHash(copy), bytes: copy.byteLength, base64: copy.toString("base64") })
}
function parsePayload(input: unknown): RevisionPayload {
  const p = payloadSchema.parse(input), bytes = Buffer.from(p.base64, "base64")
  if (bytes.toString("base64") !== p.base64 || bytes.length !== p.bytes || bytesHash(bytes) !== p.digest) fail("PAYLOAD_DIGEST_MISMATCH")
  return freezeContract(p)
}
export function createRevisionMergePolicy(input: unknown): RevisionMergePolicy {
  const body = policyBody.parse(contractSnapshot(input))
  if ((body.mode === "PRESERVE_CONFLICTS") !== (body.selector === null)) fail("POLICY_SELECTOR_MISMATCH")
  if (body.mode === "GROW_ONLY_STRING_SET" && body.selector?.mediaType !== "application/vnd.usl.gset+json") fail("GSET_MEDIA_TYPE_REQUIRED")
  return freezeContract({ ...body, digest: contractDigest(body) })
}
function parsePolicy(input: unknown): RevisionMergePolicy {
  const p = policySchema.parse(input), { digest, ...body } = p, expected = createRevisionMergePolicy(body)
  if (expected.digest !== digest) fail("POLICY_DIGEST_MISMATCH")
  return expected
}
function normalizedRevision(input: unknown) {
  const body = revisionBody.parse(contractSnapshot(input, META))
  unique(body.parents, "DUPLICATE_PARENT"); unique(body.sources, "DUPLICATE_SOURCE")
  unique(body.representations.map(p => p.id), "DUPLICATE_REPRESENTATION")
  unique(body.representations.map(p => JSON.stringify([p.role, p.mediaType])), "AMBIGUOUS_REPRESENTATION_SELECTOR")
  if (body.parents.includes(body.id)) fail("SELF_PARENT")
  if (body.kind === "CONTENT" ? body.representations.length === 0 : body.representations.length !== 0 || body.parents.length === 0) fail("REVISION_KIND_CONTENT_MISMATCH")
  body.parents.sort(compare); body.sources.sort(compare); body.representations.sort((a, b) => compare(a.id, b.id))
  body.derivedFrom.sort((a, b) => compare(resourceKey(a.resource), resourceKey(b.resource)) || compare(referenceKey(a.revision), referenceKey(b.revision)))
  unique(body.derivedFrom.map(x => JSON.stringify([resourceKey(x.resource), referenceKey(x.revision)])), "DUPLICATE_DERIVATION")
  if (body.merge) {
    body.merge.policy = parsePolicy(body.merge.policy); body.merge.inputs = sortRefs(body.merge.inputs)
    unique(body.merge.inputs.map(p => p.id), "DUPLICATE_MERGE_INPUT")
    if (body.kind !== "CONTENT" || body.representations.length !== 1 || body.merge.policy.mode === "PRESERVE_CONFLICTS" ||
        JSON.stringify(body.parents) !== JSON.stringify(body.merge.inputs.map(p => p.id))) fail("MERGE_INPUT_MISMATCH")
  }
  return body
}
/** Owner-issued IDs and declared provenance; sealing does not authenticate an actor. */
export function sealRevision(input: unknown): RevisionRecord {
  const body = normalizedRevision(input); return freezeContract({ ...body, digest: contractDigest(body) })
}
function parseRevision(input: unknown): RevisionRecord {
  const { digest, ...body } = revisionSchema.parse(input), expected = sealRevision(body)
  if (expected.digest !== digest) fail("REVISION_DIGEST_MISMATCH")
  return expected
}
function makeHistory(ownerNamespace: string, epoch: number, revisions: readonly RevisionRecord[], payloads: readonly RevisionPayload[], limits: Limits): RevisionHistory {
  const byRevision = new Map(revisions.map(r => [r.digest, r])), byPayload = new Map<string, RevisionPayload>()
  for (const p of payloads) {
    const previous = byPayload.get(p.digest)
    if (previous && (previous.base64 !== p.base64 || previous.bytes !== p.bytes)) fail("PAYLOAD_ID_COLLISION")
    byPayload.set(p.digest, p)
  }
  if (byRevision.size > limits.maxRevisions || [...byPayload.values()].reduce((n, p) => n + p.bytes, 0) > limits.maxPayloadBytes) fail("HISTORY_BUDGET_EXCEEDED")
  const used = new Set<string>()
  for (const r of byRevision.values()) {
    if (r.resource.ownerNamespace !== ownerNamespace || r.epoch > epoch) fail("HISTORY_OWNER_EPOCH_MISMATCH")
    for (const representation of r.representations) {
      const payload = byPayload.get(representation.byteDigest)
      if (!payload || payload.bytes !== representation.bytes) fail("MISSING_OR_MISMATCHED_PAYLOAD")
      used.add(payload.digest)
    }
  }
  if (used.size !== byPayload.size) fail("UNREFERENCED_PAYLOAD")
  const body = { schema: "usl-revision-history/v1" as const, ownerNamespace, epoch, revisions: sortRefs([...byRevision.values()]),
    payloads: [...byPayload.values()].sort((a, b) => compare(a.digest, b.digest)) }
  contractSnapshot(body, META)
  return freezeContract({ ...body, digest: contractDigest(body) })
}
export function createRevisionHistory(input: unknown, suppliedLimits: unknown = {}): RevisionHistory {
  const r = historyBody.parse(contractSnapshot(input, META)), limits = limitsSchema.parse(contractSnapshot(suppliedLimits))
  return makeHistory(r.ownerNamespace, r.epoch, r.revisions.map(parseRevision), r.payloads.map(parsePayload), limits)
}
export function parseRevisionHistory(input: unknown, suppliedLimits: unknown = {}): RevisionHistory {
  const { digest, ...body } = historySchema.parse(contractSnapshot(input, META)), history = createRevisionHistory(body, suppliedLimits)
  if (history.digest !== digest) fail("HISTORY_DIGEST_MISMATCH")
  return history
}

export interface RevisionIntegrityIssue { readonly code: string; readonly revisions: readonly { id: string; digest: string }[] }
export type RevisionResourceState = "HOLD" | "CONFLICT" | "DELETE_CONFLICT" | "REVIVAL_BLOCKED" | "WITHDRAWN" | "SINGLE_KNOWN_HEAD"
const budget = (limits: Limits) => { let steps = 0; return () => { if (++steps > limits.maxSteps) fail("WORK_BUDGET_EXCEEDED") } }
function selectedRepresentation(r: RevisionRecord, selector: z.infer<typeof selectorSchema>) {
  const found = r.representations.find(p => p.role === selector.role && p.mediaType === selector.mediaType)
  if (!found || r.kind !== "CONTENT") fail("SELECTOR_NOT_AVAILABLE")
  return found
}
function stringSet(r: RevisionRecord, selector: z.infer<typeof selectorSchema>, payloads: Map<string, RevisionPayload>, tick: () => void): string[] {
  const p = selectedRepresentation(r, selector), bytes = Buffer.from(payloads.get(p.byteDigest)!.base64, "base64")
  let value: unknown
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) } catch { return fail("INVALID_GSET_PAYLOAD") }
  if (!Array.isArray(value) || value.length > 10_000 || value.some(x => typeof x !== "string" || x.length > 8192)) fail("INVALID_GSET_PAYLOAD")
  const values = value as string[]; unique(values, "DUPLICATE_GSET_MEMBER")
  for (const v of values) for (const point of v) { tick(); const code = point.codePointAt(0)!; if (code >= 0xd800 && code <= 0xdfff) fail("INVALID_GSET_UNICODE") }
  return [...values].sort(compare)
}
function mergeValue(policy: RevisionMergePolicy, parents: readonly RevisionRecord[], chosen: string | null,
  nodes: Map<string, RevisionRecord>, payloads: Map<string, RevisionPayload>, tick: () => void, sets = new Map<string, string[]>()) {
  const selector = policy.selector
  if (!selector || policy.mode === "PRESERVE_CONFLICTS") fail("CONFLICT_PRESERVATION_HAS_NO_MERGED_VALUE")
  if (policy.mode === "SELECT_REPRESENTATION") {
    const selected = parents.find(r => r.id === chosen)
    if (!selected) fail("SELECTED_REVISION_NOT_A_PARENT")
    const representation = selectedRepresentation(selected, selector)
    return payloads.get(representation.byteDigest)!
  }
  if (chosen !== null) fail("GSET_CANNOT_SELECT_A_WINNER")
  const stack = [...parents], seen = new Set<string>()
  const values = (r: RevisionRecord) => {
    const key = selectedRepresentation(r, selector).byteDigest
    let s = sets.get(key); if (!s) { s = stringSet(r, selector, payloads, tick); sets.set(key, s) }; return s
  }
  while (stack.length) {
    tick(); const r = stack.pop()!
    if (seen.has(r.id)) continue
    seen.add(r.id); const current = new Set(values(r))
    for (const parentId of r.parents) {
      tick(); const parent = nodes.get(parentId)
      if (!parent) fail("MISSING_PARENT")
      for (const value of values(parent)) { tick(); if (!current.has(value)) fail("GSET_REMOVAL_IS_NOT_SUPPORTED") }
      stack.push(parent)
    }
  }
  const union = new Set<string>()
  for (const parent of parents) for (const value of values(parent)) { tick(); union.add(value) }
  if (union.size > 10_000) fail("GSET_MEMBER_LIMIT")
  return createRevisionPayload(Buffer.from(JSON.stringify([...union].sort(compare)) + "\n"))
}
function analyze(history: RevisionHistory, limits: Limits, tick = budget(limits), setCache = new Map<string, string[]>()) {
  const groups = new Map<string, RevisionRecord[]>(), issues: RevisionIntegrityIssue[] = []
  const issue = (code: string, rows: readonly RevisionRecord[]) => issues.push({ code, revisions: sortRefs(rows).map(ref) })
  const collisions = (keyOf: (r: RevisionRecord) => string, code: string) => {
    const map = new Map<string, RevisionRecord[]>()
    for (const r of history.revisions) { tick(); const key = keyOf(r), rows = map.get(key) ?? []; rows.push(r); map.set(key, rows) }
    for (const rows of map.values()) if (rows.length > 1) issue(code, rows)
  }
  for (const r of history.revisions) { const rows = groups.get(r.id) ?? []; rows.push(r); groups.set(r.id, rows) }
  collisions(r => r.id, "REVISION_ID_REUSE"); collisions(r => r.operationId, "OPERATION_ID_REUSE")
  collisions(r => JSON.stringify([r.actor.incarnation, r.actor.counter]), "ACTOR_COUNTER_REUSE")
  const incarnations = new Map<string, RevisionRecord[]>(), representations = new Map<string, RevisionRecord[]>()
  for (const r of history.revisions) {
    const members = incarnations.get(r.actor.incarnation) ?? []; members.push(r); incarnations.set(r.actor.incarnation, members)
    for (const p of r.representations) { const rows = representations.get(p.id) ?? []; rows.push(r); representations.set(p.id, rows) }
  }
  for (const rows of incarnations.values()) if (new Set(rows.map(r => JSON.stringify([r.actor.id, r.actor.writerId, r.epoch]))).size > 1) issue("ACTOR_INCARNATION_REBOUND", rows)
  for (const rows of representations.values()) if (rows.length > 1) issue("REPRESENTATION_ID_REUSE", rows)
  let edges = 0
  for (const r of history.revisions) for (const parentId of r.parents) {
    tick(); if (++edges > limits.maxEdges) fail("EDGE_BUDGET_EXCEEDED")
    const parents = groups.get(parentId)
    if (!parents) issue("MISSING_PARENT", [r])
    else if (parents.length !== 1) issue("AMBIGUOUS_PARENT", [r, ...parents])
    else if (resourceKey(parents[0]!.resource) !== resourceKey(r.resource)) issue("CROSS_RESOURCE_PARENT", [r, parents[0]!])
    else if (parents[0]!.epoch > r.epoch) issue("EPOCH_CAUSAL_REGRESSION", [parents[0]!, r])
  }
  const nodes = new Map([...groups].filter(([, rows]) => rows.length === 1).map(([id, rows]) => [id, rows[0]!]))
  const indegree = new Map<string, number>(), children = new Map<string, string[]>(), depths = new Map<string, number>()
  for (const r of nodes.values()) {
    indegree.set(r.id, r.parents.filter(id => nodes.has(id)).length)
    for (const parent of r.parents) if (nodes.has(parent)) { const rows = children.get(parent) ?? []; rows.push(r.id); children.set(parent, rows) }
  }
  const queue = [...nodes.keys()].filter(id => indegree.get(id) === 0).sort(compare)
  for (let i = 0; i < queue.length; i++) {
    tick(); const id = queue[i]!, depth = depths.get(id) ?? 0
    if (depth > limits.maxDepth) fail("DEPTH_BUDGET_EXCEEDED")
    for (const child of children.get(id) ?? []) { tick(); depths.set(child, Math.max(depths.get(child) ?? 0, depth + 1)); const left = indegree.get(child)! - 1; indegree.set(child, left); if (left === 0) queue.push(child) }
  }
  if (queue.length !== nodes.size) issue("PARENT_CYCLE", [...nodes.values()].filter(r => indegree.get(r.id)! > 0))
  if (!issues.length) {
    const payloads = new Map(history.payloads.map(p => [p.digest, p]))
    for (const r of nodes.values()) {
      const seen = new Set<string>(), stack = [...r.parents]
      while (stack.length) {
        tick(); const id = stack.pop()!; if (seen.has(id)) continue; seen.add(id); const parent = nodes.get(id)!
        if (parent.actor.incarnation === r.actor.incarnation && parent.actor.counter >= r.actor.counter) issue("ACTOR_COUNTER_REGRESSION", [parent, r])
        stack.push(...parent.parents)
      }
      if (r.merge) {
        try {
          const parents = r.merge.inputs.map(input => { const p = nodes.get(input.id)!; if (p.digest !== input.digest) fail("MERGE_PARENT_PIN_MISMATCH"); return p })
          const value = mergeValue(r.merge.policy, parents, r.merge.chosenRevision, nodes, payloads, tick, setCache), output = r.representations[0]!
          if (output.role !== r.merge.policy.selector!.role || output.mediaType !== r.merge.policy.selector!.mediaType || output.byteDigest !== value.digest || output.bytes !== value.bytes) fail("MERGE_RESULT_MISMATCH")
          const plan = { resource: r.resource, policy: r.merge.policy, inputs: r.merge.inputs, chosenRevision: r.merge.chosenRevision,
            output: { selector: r.merge.policy.selector, payloadDigest: value.digest, bytes: value.bytes } }
          if (contractDigest(plan) !== r.merge.planDigest) fail("MERGE_PLAN_DIGEST_MISMATCH")
        } catch (error) { if (error instanceof RevisionMergeError && error.code === "WORK_BUDGET_EXCEEDED") throw error; issue(error instanceof RevisionMergeError ? error.code : "INVALID_MERGE_RECORD", [r]) }
      }
    }
  }
  const resourceGroups = new Map<string, RevisionRecord[]>()
  for (const r of history.revisions) { const key = resourceKey(r.resource), rows = resourceGroups.get(key) ?? []; rows.push(r); resourceGroups.set(key, rows) }
  const resources = [...resourceGroups].sort(([a], [b]) => compare(a, b)).map(([, rows]) => {
    const usedParents = new Set(rows.flatMap(r => r.parents)), heads = rows.filter(r => !usedParents.has(r.id)), withdrawn = rows.some(r => r.kind === "TOMBSTONE")
    const state: RevisionResourceState = issues.length ? "HOLD" : heads.length > 1 ? withdrawn ? "DELETE_CONFLICT" : "CONFLICT" : withdrawn ? heads[0]?.kind === "CONTENT" ? "REVIVAL_BLOCKED" : "WITHDRAWN" : "SINGLE_KNOWN_HEAD"
    return { resource: rows[0]!.resource, state, withdrawn, frontier: issues.length ? [] : sortRefs(heads).map(ref) }
  })
  return freezeContract({ integrity: issues.length ? "HOLD" as const : "READY" as const,
    issues: issues.sort((a, b) => compare(a.code, b.code) || compare(JSON.stringify(a.revisions), JSON.stringify(b.revisions))), resources,
    freshness: "OBSERVED_HISTORY_ONLY" as const, activation: "OWNER_DECISION_REQUIRED" as const, authority: "NOT_GRANTED" as const,
    actorAuthentication: "NOT_PERFORMED" as const, semanticTruth: "NOT_EVALUATED" as const })
}
export function inspectRevisionHistory(input: unknown, suppliedLimits: unknown = {}) {
  const limits = limitsSchema.parse(contractSnapshot(suppliedLimits)); return analyze(parseRevisionHistory(input, limits), limits)
}
export function combineRevisionHistories(leftInput: unknown, rightInput: unknown, suppliedPins: unknown, suppliedLimits: unknown = {}) {
  const pins = z.strictObject({ allowedOwnerNamespace: id, expectedLeftDigest: hash, expectedRightDigest: hash }).parse(contractSnapshot(suppliedPins))
  const limits = limitsSchema.parse(contractSnapshot(suppliedLimits)), left = parseRevisionHistory(leftInput, limits), right = parseRevisionHistory(rightInput, limits)
  if (left.digest !== pins.expectedLeftDigest || right.digest !== pins.expectedRightDigest) fail("IMPORT_PIN_MISMATCH")
  if (left.ownerNamespace !== pins.allowedOwnerNamespace || right.ownerNamespace !== pins.allowedOwnerNamespace) fail("OWNER_NAMESPACE_MISMATCH")
  if (left.epoch !== right.epoch) fail("EPOCH_REJOIN_REQUIRED")
  const history = makeHistory(left.ownerNamespace, left.epoch, [...left.revisions, ...right.revisions], [...left.payloads, ...right.payloads], limits)
  return freezeContract({ history, analysis: analyze(history, limits), addedRevisions: history.revisions.length - left.revisions.length,
    duplicateRevisions: right.revisions.length - (history.revisions.length - left.revisions.length), activation: "NOT_PERFORMED" as const })
}
export function readRevisionRepresentation(input: unknown, supplied: unknown, suppliedLimits: unknown = {}) {
  const selection = z.strictObject({ revision: referenceSchema, representationId: id, expectedByteDigest: hash }).parse(contractSnapshot(supplied))
  const history = parseRevisionHistory(input, suppliedLimits), r = history.revisions.find(r => r.id === selection.revision.id && r.digest === selection.revision.digest)
  if (!r) fail("REVISION_PIN_NOT_FOUND")
  const representation = r.representations.find(p => p.id === selection.representationId)
  if (!representation || representation.byteDigest !== selection.expectedByteDigest) fail("REPRESENTATION_PIN_MISMATCH")
  const payload = history.payloads.find(p => p.digest === representation.byteDigest)!
  return { bytes: Uint8Array.from(Buffer.from(payload.base64, "base64")), revision: r, representation,
    freshness: "HISTORICAL_DECLARATION_ONLY" as const, authority: "NOT_GRANTED" as const }
}

const writerSchema = z.strictObject({ actorId: id, writerId: id, resources: z.array(resourceSchema.shape.nativeId).min(1).max(128),
  policies: z.array(z.strictObject({ id, version: integer, digest: hash })).max(64), allowWithdraw: z.boolean() })
const contentInput = z.strictObject({ ...selectorSchema.shape, payload: payloadSchema })
const authorSchema = z.strictObject({ schema: z.literal("usl-revision-author/v1"), operationId: id, expectedHistoryDigest: hash,
  nativeId: resourceSchema.shape.nativeId, parents: z.array(referenceSchema).max(64), kind: z.enum(["CONTENT", "TOMBSTONE"]),
  content: z.array(contentInput).max(16), sources: z.array(id).max(64), declaredAt: z.iso.datetime({ offset: false }).nullable() })
const mergeRequestSchema = z.strictObject({ schema: z.literal("usl-revision-merge/v1"), operationId: id, expectedHistoryDigest: hash,
  nativeId: resourceSchema.shape.nativeId, expectedFrontier: z.array(referenceSchema).min(1).max(64),
  policy: z.strictObject({ id, version: integer, digest: hash }), chosenRevision: id.nullable(), sources: z.array(id).max(64), declaredAt: z.iso.datetime({ offset: false }).nullable() })
const restoreSchema = z.strictObject({ schema: z.literal("usl-revision-restore-as-new/v1"), operationId: id, expectedHistoryDigest: hash,
  newNativeId: resourceSchema.shape.nativeId, sourceHistory: z.unknown(), expectedSourceHistoryDigest: hash, sourceRevision: referenceSchema,
  selector: selectorSchema, sources: z.array(id).max(64), declaredAt: z.iso.datetime({ offset: false }).nullable() })
export interface RevisionWriter { readonly actorId: string; readonly writerId: string; readonly incarnation: string; readonly epoch: number; readonly limitation: "PROCESS_LOCAL_WRITER_NOT_PORTABLE_AUTHORITY" }
/** The trusted host owns this optional in-memory consumer. Persistence/CAS and peer authentication remain outside it. */
export function createRevisionConsumer(config: unknown) {
  const c = z.strictObject({ ownerNamespace: id, initialHistory: z.unknown().optional(), expectedHistoryDigest: hash.optional(), policies: z.array(z.unknown()).max(64).default([]), limits: limitsSchema.default(limitsSchema.parse({})) }).parse(contractSnapshot(config, META))
  if ((c.initialHistory === undefined) !== (c.expectedHistoryDigest === undefined)) fail("INITIAL_HISTORY_PIN_MISMATCH")
  const policies = c.policies.map(parsePolicy); unique(policies.map(p => JSON.stringify([p.id, p.version])), "DUPLICATE_POLICY_VERSION")
  let history = c.initialHistory === undefined ? createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: c.ownerNamespace, epoch: 1, revisions: [], payloads: [] }, c.limits) : parseRevisionHistory(c.initialHistory, c.limits)
  if (history.ownerNamespace !== c.ownerNamespace || (c.initialHistory !== undefined && history.digest !== c.expectedHistoryDigest)) fail("INITIAL_HISTORY_PIN_MISMATCH")
  type Lease = { registration: z.infer<typeof writerSchema>; handle: RevisionWriter; counter: number; revoked: boolean; operations: Map<string, { commandDigest: string; revision: RevisionRecord }> }
  const leases = new WeakMap<object, Lease>(), live = new Set<Lease>(), usedIncarnations = new Set(history.revisions.map(r => r.actor.incarnation)); let closed = false, issued = 0
  const issueWriter = (input: unknown): RevisionWriter => {
    if (closed) fail("CONSUMER_CLOSED")
    if (issued >= c.limits.maxWriters) fail("WRITER_BUDGET_EXCEEDED")
    const registration = writerSchema.parse(contractSnapshot(input)); unique(registration.resources, "DUPLICATE_WRITER_RESOURCE")
    unique(registration.policies.map(p => JSON.stringify([p.id, p.version])), "DUPLICATE_WRITER_POLICY")
    for (const selected of registration.policies) if (!policies.some(p => p.id === selected.id && p.version === selected.version && p.digest === selected.digest)) fail("WRITER_POLICY_NOT_REGISTERED")
    let incarnation = ""
    for (let attempt = 0; attempt < 4; attempt++) { const candidate = `urn:usl:actor-incarnation:${randomUUID()}`; if (!usedIncarnations.has(candidate)) { incarnation = candidate; break } }
    if (!incarnation) fail("INCARNATION_ALLOCATION_FAILED")
    usedIncarnations.add(incarnation); issued++
    const handle = freezeContract({ actorId: registration.actorId, writerId: registration.writerId, incarnation, epoch: history.epoch,
      limitation: "PROCESS_LOCAL_WRITER_NOT_PORTABLE_AUTHORITY" as const })
    const lease = { registration: freezeContract(registration), handle, counter: 0, revoked: false, operations: new Map() }; leases.set(handle, lease); live.add(lease); return handle
  }
  const checkLease = (handle: RevisionWriter, nativeId: string, tick: () => void, sets: Map<string, string[]>) => {
    const lease = leases.get(handle)
    if (!lease || lease.revoked || closed || handle.epoch !== history.epoch) fail("WRITER_NOT_AUTHORIZED")
    if (!lease.registration.resources.includes(nativeId)) fail("RESOURCE_NOT_ALLOWED")
    const analysis = analyze(history, c.limits, tick, sets)
    if (analysis.integrity !== "READY") fail("HISTORY_INTEGRITY_HOLD")
    return { lease, analysis }
  }
  const result = (revision: RevisionRecord, replayed: boolean, analysis: ReturnType<typeof analyze>) => freezeContract({ status: replayed ? "REPLAYED" as const : "APPENDED" as const, revision,
    history, analysis, storage: "IN_MEMORY_ONLY" as const, activation: "NOT_PERFORMED" as const, authority: "NOT_GRANTED" as const })
  const replay = (lease: Lease, operationId: string, commandDigest: string, analysis: ReturnType<typeof analyze>) => {
    const known = lease.operations.get(operationId)
    if (known) { if (known.commandDigest !== commandDigest) fail("OPERATION_RETRY_CHANGED"); return result(known.revision, true, analysis) }
    if (history.revisions.some(r => r.operationId === operationId)) fail("OPERATION_ALREADY_RECORDED")
    return null
  }
  const publish = (lease: Lease, operationId: string, commandDigest: string, nativeId: string, parents: readonly RevisionRecord[],
    content: readonly z.infer<typeof contentInput>[], kind: "CONTENT" | "TOMBSTONE", sources: readonly string[], declaredAt: string | null,
    merge: z.infer<typeof mergeSchema> | null, tick: () => void, sets: Map<string, string[]>, derivedFrom: z.infer<typeof revisionBody>["derivedFrom"] = []) => {
    const counter = lease.counter + 1; if (!Number.isSafeInteger(counter) || counter >= Number.MAX_SAFE_INTEGER) fail("ACTOR_COUNTER_EXHAUSTED")
    const revisionId = "urn:usl:revision:" + contractDigest({ ownerNamespace: c.ownerNamespace, incarnation: lease.handle.incarnation, counter, operationId }).slice(7)
    const representationInputs = content.map(x => ({ ...x, payload: parsePayload(x.payload) }))
    const revision = sealRevision({ schema: "usl-revision-record/v1", id: revisionId, resource: { ownerNamespace: c.ownerNamespace, nativeId }, epoch: history.epoch,
      actor: { id: lease.handle.actorId, incarnation: lease.handle.incarnation, writerId: lease.handle.writerId, counter }, operationId,
      parents: parents.map(p => p.id), kind, representations: representationInputs.map(x => ({ id: "urn:usl:representation:" + contractDigest({ revisionId, role: x.role, mediaType: x.mediaType, payload: x.payload.digest }).slice(7),
        role: x.role, mediaType: x.mediaType, byteDigest: x.payload.digest, bytes: x.payload.bytes })), sources: [...sources], declaredAt, merge, derivedFrom })
    const next = makeHistory(c.ownerNamespace, history.epoch, [...history.revisions, revision], [...history.payloads, ...representationInputs.map(x => x.payload)], c.limits)
    const analysis = analyze(next, c.limits, tick, sets)
    if (analysis.integrity !== "READY") fail("AUTHORED_REVISION_INTEGRITY_HOLD")
    history = next; lease.counter = counter; lease.operations.set(operationId, { commandDigest, revision }); return result(revision, false, analysis)
  }
  const author = (handle: RevisionWriter, input: unknown) => {
    const r = authorSchema.parse(contractSnapshot(input, META)); r.parents = sortRefs(r.parents); r.sources.sort(compare); r.content.sort((a, b) => compare(a.role, b.role) || compare(a.mediaType, b.mediaType))
    const tick = budget(c.limits), sets = new Map<string, string[]>(), { lease, analysis } = checkLease(handle, r.nativeId, tick, sets), commandDigest = contractDigest(r), duplicate = replay(lease, r.operationId, commandDigest, analysis)
    if (duplicate) return duplicate
    if (history.digest !== r.expectedHistoryDigest) fail("STALE_HISTORY")
    const records = history.revisions.filter(p => p.resource.nativeId === r.nativeId), parents = r.parents.map(p => {
      const found = records.find(v => v.id === p.id && v.digest === p.digest); if (!found) return fail("PARENT_PIN_NOT_FOUND"); return found
    })
    unique(parents.map(p => p.id), "DUPLICATE_PARENT")
    if (r.kind === "CONTENT") {
      if (records.some(p => p.kind === "TOMBSTONE")) fail("WITHDRAWN_RESOURCE")
      if (parents.length > 1) fail("EXPLICIT_MERGE_POLICY_REQUIRED")
      if (records.length && !parents.length) fail("EXISTING_RESOURCE_REQUIRES_PARENT")
    } else {
      if (!lease.registration.allowWithdraw) fail("WITHDRAWAL_NOT_ALLOWED")
      const frontier = analysis.resources.find(v => v.resource.nativeId === r.nativeId)?.frontier
      if (!frontier || contractDigest(frontier) !== contractDigest(r.parents)) fail("WITHDRAWAL_FRONTIER_MISMATCH")
    }
    return publish(lease, r.operationId, commandDigest, r.nativeId, parents, r.content, r.kind, r.sources, r.declaredAt, null, tick, sets)
  }
  const merge = (handle: RevisionWriter, input: unknown) => {
    const r = mergeRequestSchema.parse(contractSnapshot(input)); r.expectedFrontier = sortRefs(r.expectedFrontier); r.sources.sort(compare)
    const tick = budget(c.limits), sets = new Map<string, string[]>(), { lease, analysis } = checkLease(handle, r.nativeId, tick, sets), commandDigest = contractDigest(r), duplicate = replay(lease, r.operationId, commandDigest, analysis)
    if (duplicate) return duplicate
    if (history.digest !== r.expectedHistoryDigest) fail("STALE_HISTORY")
    if (!lease.registration.policies.some(p => contractDigest(p) === contractDigest(r.policy))) fail("MERGE_POLICY_NOT_ALLOWED")
    const policy = policies.find(p => p.id === r.policy.id && p.version === r.policy.version && p.digest === r.policy.digest)!
    const view = analysis.resources.find(p => p.resource.nativeId === r.nativeId)
    if (!view || contractDigest(view.frontier) !== contractDigest(r.expectedFrontier)) fail("MERGE_FRONTIER_MISMATCH")
    if (view.withdrawn) fail("WITHDRAWN_RESOURCE")
    if (view.frontier.length < 2 || policy.mode === "PRESERVE_CONFLICTS") return freezeContract({ status: view.frontier.length < 2 ? "NO_MERGE_REQUIRED" as const : "CONFLICT_PRESERVED" as const,
      history, analysis, storage: "IN_MEMORY_ONLY" as const, activation: "NOT_PERFORMED" as const, authority: "NOT_GRANTED" as const })
    const nodes = new Map(history.revisions.map(p => [p.id, p])), parents = view.frontier.map(p => nodes.get(p.id)!), payloads = new Map(history.payloads.map(p => [p.digest, p]))
    const value = mergeValue(policy, parents, r.chosenRevision, nodes, payloads, tick, sets)
    const plan = { resource: view.resource, policy, inputs: view.frontier, chosenRevision: r.chosenRevision, output: { selector: policy.selector, payloadDigest: value.digest, bytes: value.bytes } }
    return publish(lease, r.operationId, commandDigest, r.nativeId, parents, [{ ...policy.selector!, payload: value }], "CONTENT", r.sources, r.declaredAt,
      { policy, inputs: view.frontier, chosenRevision: r.chosenRevision, scope: "SELECTED_REPRESENTATION_ONLY", planDigest: contractDigest(plan) }, tick, sets)
  }
  const importHistory = (input: unknown, expectedDigest: string) => {
    if (closed) fail("CONSUMER_CLOSED")
    const known = new Set(history.revisions.map(r => r.digest))
    const merged = combineRevisionHistories(history, input, { allowedOwnerNamespace: c.ownerNamespace, expectedLeftDigest: history.digest, expectedRightDigest: expectedDigest }, c.limits)
    const added = merged.history.revisions.filter(r => !known.has(r.digest)), revokedWriterIncarnations: string[] = []
    for (const r of added) usedIncarnations.add(r.actor.incarnation)
    for (const lease of live) if (added.some(r => r.actor.incarnation === lease.handle.incarnation)) { lease.revoked = true; live.delete(lease); revokedWriterIncarnations.push(lease.handle.incarnation) }
    history = merged.history; return freezeContract({ ...merged, revokedWriterIncarnations: revokedWriterIncarnations.sort(compare) })
  }
  const restoreAsNew = (handle: RevisionWriter, input: unknown) => {
    const r = restoreSchema.parse(contractSnapshot(input, META)), tick = budget(c.limits), sets = new Map<string, string[]>()
    const source = parseRevisionHistory(r.sourceHistory, c.limits)
    if (source.ownerNamespace !== c.ownerNamespace || source.digest !== r.expectedSourceHistoryDigest) fail("RESTORE_SOURCE_PIN_MISMATCH")
    r.sourceHistory = source; r.sources.sort(compare); unique(r.sources, "DUPLICATE_SOURCE")
    const { lease, analysis } = checkLease(handle, r.newNativeId, tick, sets), commandDigest = contractDigest(r), duplicate = replay(lease, r.operationId, commandDigest, analysis)
    if (duplicate) return freezeContract({ ...duplicate, sourceArchiveRequired: true as const, sourceArchive: source })
    if (history.digest !== r.expectedHistoryDigest) fail("STALE_HISTORY")
    if (history.revisions.some(p => p.resource.nativeId === r.newNativeId)) fail("RESTORE_AS_NEW_REQUIRES_UNUSED_ID")
    if (analyze(source, c.limits, tick, sets).integrity !== "READY") fail("RESTORE_SOURCE_INTEGRITY_HOLD")
    const revision = source.revisions.find(p => p.id === r.sourceRevision.id && p.digest === r.sourceRevision.digest)
    if (!revision) fail("RESTORE_SOURCE_REVISION_NOT_FOUND")
    const selected = selectedRepresentation(revision, r.selector), payload = source.payloads.find(p => p.digest === selected.byteDigest)!
    const sources = [...new Set([...revision.sources, ...r.sources])].sort(compare)
    const recorded = publish(lease, r.operationId, commandDigest, r.newNativeId, [], [{ ...r.selector, payload }], "CONTENT", sources, r.declaredAt, null, tick, sets,
      [{ resource: revision.resource, revision: ref(revision) }])
    return freezeContract({ ...recorded, sourceArchiveRequired: true as const, sourceArchive: source })
  }
  return Object.freeze({ snapshot: () => history, inspect: () => analyze(history, c.limits), issueWriter, author, merge, importHistory, restoreAsNew,
    revokeWriter: (handle: RevisionWriter) => { const lease = leases.get(handle); if (!lease) fail("UNKNOWN_WRITER"); lease.revoked = true; live.delete(lease) },
    close: () => { closed = true; for (const lease of live) lease.revoked = true; live.clear() } })
}
