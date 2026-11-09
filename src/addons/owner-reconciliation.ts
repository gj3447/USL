/** CP14: immutable history, registered owner observations and non-executable update plans. */
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { cliOperationBindingSchema } from "../cli-operation.js"
import { connectCliReconciler, type CliReconcilerRegistration } from "../cli-recovery.js"

const META = 4 * 1024 * 1024, OVERHEAD = 16 * 1024, hash = contractHash, id = contractIri.max(512)
const text = z.string().min(1).max(1024).regex(/^[^\u0000-\u001f\u007f]+$/u), record = z.record(z.string(), z.unknown())
const operationSchema = cliOperationBindingSchema
const time = z.iso.datetime({ offset: false })
const locator = id.refine(value => {
  try { const u = new URL(value); return !u.username && !u.password && !u.search && !u.hash } catch { return false }
}, "evidence locators must not contain credentials/query/fragment")
const evidenceSchema = z.strictObject({ locator, digest: hash, kind: z.enum(["OWNER_STATUS", "OWNER_STATE", "SUPPORTING_ARTIFACT"]) })
const intentBody = z.strictObject({ schema: z.literal("usl-owner-operation-intent/v1"), ownerId: id, action: text, resourceId: id,
  namespace: text, key: z.string().min(1).max(256), payload: z.unknown(), declaredAt: time,
  meaning: z.enum(["OWNER_OPERATION_INTENT", "DERIVED_OWNER_REFERENCE"]) })
export function ownerOperationSemanticDigest(input: { ownerId: string; action: string; resourceId: string; namespace: string; payload: unknown }) {
  return contractDigest({ schema: "usl-owner-operation-meaning/v1", ...contractSnapshot(input) })
}
export function createOwnerOperationIntent(input: unknown) {
  const body = intentBody.parse(contractSnapshot(input)), { namespace, key, ...rest } = body
  const operation = operationSchema.parse({ namespace, key, semanticDigest: ownerOperationSemanticDigest({ ownerId: body.ownerId, action: body.action, resourceId: body.resourceId, namespace, payload: body.payload }) })
  return freezeContract({ ...rest, operation })
}
const storedIntent = intentBody.omit({ namespace: true, key: true }).extend({ operation: operationSchema })
const cliContext = z.strictObject({ attempt: text, intentDigest: hash, planDigest: hash, requestDigest: hash, action: text, ownerId: text, operation: operationSchema.optional() })
const historyInputSchema = z.strictObject({ schema: z.literal("usl-owner-history-input/v1"), id, ownerId: id, action: text, resourceId: id,
  format: z.enum(["OWNER_OPERATION_RECORD", "CLI_CALLBACK_CONTEXT"]), document: record, sourceLocator: locator, recordedAt: time })
const historySchema = historyInputSchema.omit({ schema: true }).extend({ schema: z.literal("usl-owner-reconciliation-history/v1"), operation: operationSchema.nullable(),
  documentDigest: hash, intentDigest: hash, receiptDigest: hash.nullable(), digest: hash })
export type OwnerReconciliationHistory = Readonly<z.infer<typeof historySchema>>
export function createOwnerReconciliationHistory(input: unknown): OwnerReconciliationHistory {
  const p = historyInputSchema.parse(contractSnapshot(input)), { schema: _, ...body } = p
  let operation: z.infer<typeof operationSchema> | null, intentDigest: string, receiptDigest: string | null
  if (p.format === "CLI_CALLBACK_CONTEXT") {
    const context = cliContext.parse(p.document)
    if (context.action !== p.action) throw new Error("CLI historical action differs from callback context")
    operation = context.operation ?? null; intentDigest = context.intentDigest; receiptDigest = null
  } else {
    const intent = storedIntent.parse(p.document.intent)
    if (intent.ownerId !== p.ownerId || intent.action !== p.action || intent.resourceId !== p.resourceId || intent.operation.semanticDigest !== ownerOperationSemanticDigest({
      ownerId: intent.ownerId, action: intent.action, resourceId: intent.resourceId, namespace: intent.operation.namespace, payload: intent.payload })) throw new Error("historical operation binding mismatch")
    operation = intent.operation; intentDigest = contractDigest(intent)
    receiptDigest = p.document.receipt === null || p.document.receipt === undefined ? null : contractDigest(p.document.receipt)
  }
  const value = { schema: "usl-owner-reconciliation-history/v1" as const, ...body, operation, documentDigest: contractDigest(p.document), intentDigest, receiptDigest }
  return freezeContract({ ...value, digest: contractDigest(value) })
}
export function parseOwnerReconciliationHistory(input: unknown) {
  const raw = historySchema.parse(contractSnapshot(input)), { operation: _, documentDigest: __, intentDigest: ___, receiptDigest: ____, digest, schema: _____, ...body } = raw
  const expected = createOwnerReconciliationHistory({ schema: "usl-owner-history-input/v1", ...body })
  if (contractDigest(raw) !== contractDigest(expected) || digest !== expected.digest) throw new Error("historical evidence digest mismatch")
  return expected
}
const capability = z.strictObject({ mode: z.enum(["OWNER_DECLARED", "UNSUPPORTED", "UNKNOWN"]), scopeDigest: hash.nullable() })
const allowedSchema = z.strictObject({ operation: operationSchema, action: text, resourceId: id, effectDomain: text })
const cliBindingSchema = z.strictObject({ id: text, action: text, resourceId: id, hostDigest: hash, bindingsDigest: hash })
const profileBody = z.strictObject({ schema: z.literal("usl-owner-reconciliation-profile/v1"), id, version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), ownerId: id, scopeDigest: hash, validFrom: time, validUntil: time,
  allowed: z.array(allowedSchema).min(1).max(256), statusLookup: z.enum(["TERMINAL_OPERATION_STATUS", "STATE_ONLY", "UNSUPPORTED"]),
  idempotency: capability.extend({ namespace: text.nullable() }), conditionalUpdate: capability,
  cliBindings: z.array(cliBindingSchema).max(64).default([]), timeoutMs: z.number().int().min(1).max(60_000).default(15_000),
  maxResponseBytes: z.number().int().min(128).max(1024 * 1024).default(64 * 1024), maxQueries: z.number().int().min(1).max(1024).default(64),
  maxJournalBytes: z.number().int().min(32768).max(META).default(2 * 1024 * 1024), maxHistoricalBytes: z.number().int().min(1).max(META).default(1024 * 1024),
  maxJournalEntries: z.number().int().min(2).max(2048).default(256), maxConcurrent: z.number().int().min(1).max(4).default(1) })
const profileSchema = profileBody.extend({ digest: hash })
export type OwnerReconciliationProfile = Readonly<z.infer<typeof profileSchema>>
const operationKey = (o: z.infer<typeof operationSchema>) => JSON.stringify([o.namespace, o.key])
export function createOwnerReconciliationProfile(input: unknown): OwnerReconciliationProfile {
  const p = profileBody.parse(contractSnapshot(input, META))
  if (Date.parse(p.validUntil) <= Date.parse(p.validFrom)) throw new Error("invalid owner scope interval")
  if (new Set(p.allowed.map(a => operationKey(a.operation))).size !== p.allowed.length || new Set(p.cliBindings.map(b => b.id)).size !== p.cliBindings.length) throw new Error("duplicate owner operation or CLI binding")
  for (const c of [p.idempotency, p.conditionalUpdate]) if ((c.mode === "OWNER_DECLARED") !== (c.scopeDigest !== null)) throw new Error("capability scope pin mismatch")
  if ((p.idempotency.mode === "OWNER_DECLARED") !== (p.idempotency.namespace !== null)) throw new Error("idempotency namespace missing or unbound")
  for (const b of p.cliBindings) if (!p.allowed.some(a => a.action === b.action && a.resourceId === b.resourceId)) throw new Error("CLI binding is outside owner scope")
  p.allowed.sort((a, b) => operationKey(a.operation) < operationKey(b.operation) ? -1 : 1); p.cliBindings.sort((a, b) => a.id < b.id ? -1 : 1)
  return freezeContract({ ...p, digest: contractDigest(p) })
}
function parseProfile(input: unknown) {
  const { digest, ...body } = profileSchema.parse(contractSnapshot(input, META)), p = createOwnerReconciliationProfile(body)
  if (p.digest !== digest) throw new Error("owner profile digest mismatch"); return p
}
const historyRefSchema = z.strictObject({ id, digest: hash, documentDigest: hash, intentDigest: hash, receiptDigest: hash.nullable(), format: historyInputSchema.shape.format })
const profileRefSchema = z.strictObject({ id, version: z.number().int().positive(), digest: hash, ownerId: id, scopeDigest: hash })
const querySchema = z.strictObject({ schema: z.literal("usl-owner-status-query/v1"), requestId: id, ownerId: id, profileDigest: hash, scopeDigest: hash,
  operation: operationSchema, action: text, resourceId: id, effectDomain: text, historicalDigest: hash })
export type OwnerStatusQuery = Readonly<z.infer<typeof querySchema>>
const responseSchema = z.strictObject({ schema: z.literal("usl-owner-status-observation/v1"), ownerId: id, scopeDigest: hash, effectDomain: text,
  operation: operationSchema.nullable(), outcome: z.enum(["APPLIED", "NOT_APPLIED", "PENDING", "UNKNOWN", "UNSUPPORTED"]), terminal: z.boolean(), observedAt: time,
  state: z.strictObject({ resourceId: id, projection: record, token: text.nullable() }).nullable(), evidence: z.array(evidenceSchema).max(128) })
export type OwnerStatusObservation = Readonly<z.infer<typeof responseSchema>>
const queryIntentData = z.strictObject({ kind: z.literal("QUERY_INTENT"), query: querySchema, reservedBytes: z.number().int().positive().max(META) })
const observationData = z.strictObject({ kind: z.literal("OBSERVATION"), queryIntentDigest: hash, disposition: z.enum(["OBSERVED", "HOLD"]), reasons: z.array(text).max(32),
  operationComparison: z.enum(["MATCH", "MISMATCH", "UNSUPPORTED", "UNKNOWN"]), outcome: z.enum(["APPLIED", "NOT_APPLIED", "UNKNOWN"]),
  stateComparison: z.enum(["MATCH", "DRIFT", "UNPINNED", "UNKNOWN"]), currentState: z.strictObject({ resourceId: id, digest: hash, ownerTokenDigest: hash.nullable() }).nullable(),
  ownerObservedAt: time.nullable(), evidence: z.array(evidenceSchema).max(128), queryCalled: z.boolean(), ownerMutationsRequested: z.literal(0),
  automaticRetry: z.literal(false), exactlyOnce: z.literal("NOT_CLAIMED"), semanticTruth: z.literal("NOT_EVALUATED") })
const entryBody = z.strictObject({ schema: z.literal("usl-owner-reconciliation-entry/v1"), sequence: z.number().int().positive(), previousDigest: hash.nullable(),
  requestId: id, requestDigest: hash, historical: historyRefSchema, profile: profileRefSchema, recordedAt: time,
  data: z.discriminatedUnion("kind", [queryIntentData, observationData]) })
const entrySchema = entryBody.extend({ digest: hash })
export type OwnerReconciliationEntry = Readonly<z.infer<typeof entrySchema>>
const journalBody = z.strictObject({ schema: z.literal("usl-owner-reconciliation-journal/v1"), ownerId: id, entries: z.array(entrySchema).max(2048),
  ordering: z.literal("LOCAL_APPEND_ORDER_NOT_OWNER_CAUSALITY"), authority: z.literal("NOT_GRANTED") })
const journalSchema = journalBody.extend({ digest: hash })
export type OwnerReconciliationJournal = Readonly<z.infer<typeof journalSchema>>
function journal(ownerId: string, entries: readonly OwnerReconciliationEntry[]): OwnerReconciliationJournal {
  const body = { schema: "usl-owner-reconciliation-journal/v1" as const, ownerId, entries: [...entries], ordering: "LOCAL_APPEND_ORDER_NOT_OWNER_CAUSALITY" as const, authority: "NOT_GRANTED" as const }
  return freezeContract({ ...body, digest: contractDigest(body) })
}
export function parseOwnerReconciliationJournal(input: unknown): OwnerReconciliationJournal {
  const p = journalSchema.parse(contractSnapshot(input, META)), pending = new Map<string, OwnerReconciliationEntry>(), completed = new Set<string>()
  let previous: string | null = null
  for (const [index, entry] of p.entries.entries()) {
    const { digest, ...body } = entry
    if (entry.sequence !== index + 1 || entry.previousDigest !== previous || contractDigest(body) !== digest || entry.profile.ownerId !== p.ownerId) throw new Error("invalid owner journal chain")
    if (entry.data.kind === "QUERY_INTENT") {
      if (pending.has(entry.requestId) || entry.data.query.requestId !== entry.requestId || entry.data.query.ownerId !== p.ownerId || entry.data.query.historicalDigest !== entry.historical.digest ||
          entry.data.query.profileDigest !== entry.profile.digest || entry.data.query.scopeDigest !== entry.profile.scopeDigest) throw new Error("invalid query reservation")
      pending.set(entry.requestId, entry)
    } else {
      const intent = pending.get(entry.requestId)
      if (!intent || completed.has(entry.requestId) || intent.digest !== entry.data.queryIntentDigest || intent.requestDigest !== entry.requestDigest ||
          contractDigest(intent.historical) !== contractDigest(entry.historical) || contractDigest(intent.profile) !== contractDigest(entry.profile)) throw new Error("observation differs from reserved query")
      const d = entry.data
      if (d.disposition === "OBSERVED" ? d.reasons.length > 0 || d.operationComparison !== "MATCH" || d.outcome === "UNKNOWN" || d.currentState === null ||
          !["MATCH", "UNPINNED"].includes(d.stateComparison) || !d.queryCalled : d.reasons.length === 0) throw new Error("observation disposition overstates evidence")
      if ((d.currentState === null) !== (d.stateComparison === "UNKNOWN")) throw new Error("state observation/comparison mismatch")
      completed.add(entry.requestId)
    }
    previous = digest
  }
  if (journal(p.ownerId, p.entries).digest !== p.digest) throw new Error("owner journal digest mismatch")
  return freezeContract(p)
}
const requestSchema = z.strictObject({ schema: z.literal("usl-owner-reconciliation-request/v1"), id, profileDigest: hash, scopeDigest: hash,
  expectedHistoricalDigest: hash, expectedStateDigest: hash.nullable(), expectedOwnerTokenDigest: hash.nullable().default(null) })
export interface OwnerReconciliationPorts {
  readonly query: (context: OwnerStatusQuery, signal: AbortSignal) => Promise<unknown>
  readonly wallNow?: () => number
  readonly monotonicNow?: () => number
}
class Stop extends Error { constructor(readonly code: string) { super(code) } }
const historicalRef = (h: OwnerReconciliationHistory) => ({ id: h.id, digest: h.digest, documentDigest: h.documentDigest, intentDigest: h.intentDigest, receiptDigest: h.receiptDigest, format: h.format })
const tokenDigest = (ownerId: string, scopeDigest: string, resourceId: string, token: string) => contractDigest({ schema: "usl-owner-state-token-pin/v1", ownerId, scopeDigest, resourceId, token })
export function createOwnerReconciliationHost(config: unknown, ports: OwnerReconciliationPorts) {
  const c = z.strictObject({ profile: z.unknown(), initialJournal: z.unknown().optional(), expectedJournalDigest: hash.optional() }).parse(contractSnapshot(config, META))
  const profile = parseProfile(c.profile), query = ports.query, wall = ports.wallNow ?? Date.now, mono = ports.monotonicNow ?? (() => performance.now())
  if (typeof query !== "function" || (c.initialJournal === undefined) !== (c.expectedJournalDigest === undefined)) throw new Error("invalid registered owner host")
  let entries: OwnerReconciliationEntry[] = c.initialJournal === undefined ? [] : [...parseOwnerReconciliationJournal(c.initialJournal).entries]
  if (c.initialJournal !== undefined && (parseOwnerReconciliationJournal(c.initialJournal).ownerId !== profile.ownerId || journal(profile.ownerId, entries).digest !== c.expectedJournalDigest)) throw new Error("restored owner journal pin mismatch")
  const startedWall = wall(), startedMono = mono(), expires = Date.parse(profile.validUntil), leaseMs = expires - startedWall
  if (!Number.isFinite(startedWall) || !Number.isFinite(startedMono)) throw new Error("invalid owner host clock")
  let lastWall = startedWall, lastMono = startedMono, revoked = false, inFlight = 0, heldHistoryBytes = 0
  const signals = new Set<AbortController>(), histories = new Map<string, OwnerReconciliationHistory>()
  const historicalPins = new Map<string, string>()
  type Captured = { history: OwnerReconciliationHistory; request: z.infer<typeof requestSchema> }
  const live = new WeakMap<object, Captured>()
  type Result = { status: "OBSERVED" | "HOLD"; reasons: readonly string[]; observation: OwnerReconciliationEntry | null; replayed: boolean; ownerMutationsRequested: 0; automaticRetry: false }
  const result = (status: "OBSERVED" | "HOLD", reasons: readonly string[], observation: OwnerReconciliationEntry | null = null, replayed = false): Result =>
    freezeContract({ status, reasons, observation, replayed, ownerMutationsRequested: 0 as const, automaticRetry: false as const })
  const requests = new Map<string, { digest: string; promise?: Promise<Result>; observation?: OwnerReconciliationEntry; restored: boolean }>()
  for (const entry of entries) {
    if (historicalPins.has(entry.historical.id) && historicalPins.get(entry.historical.id) !== entry.historical.digest) throw new Error("restored historical ID reuse")
    historicalPins.set(entry.historical.id, entry.historical.digest)
    if (entry.data.kind === "QUERY_INTENT") requests.set(entry.requestId, { digest: entry.requestDigest, restored: true })
    else requests.get(entry.requestId)!.observation = entry
  }
  const scope = () => {
    if (revoked) throw new Stop("OWNER_SCOPE_REVOKED")
    const nowWall = wall(), nowMono = mono()
    if (!Number.isFinite(nowWall) || !Number.isFinite(nowMono) || nowWall < lastWall || nowMono < lastMono) throw new Stop("OWNER_CLOCK_REGRESSION")
    lastWall = nowWall; lastMono = nowMono
    if (nowWall < Date.parse(profile.validFrom)) throw new Stop("OWNER_SCOPE_NOT_YET_VALID")
    if (nowWall >= expires || nowMono - startedMono >= leaseMs) throw new Stop("OWNER_SCOPE_EXPIRED")
  }
  const pendingReservations = () => entries.filter(e => e.data.kind === "QUERY_INTENT" && !entries.some(o => o.data.kind === "OBSERVATION" && o.data.queryIntentDigest === e.digest))
  const append = (r: z.infer<typeof requestSchema>, h: OwnerReconciliationHistory, data: z.infer<typeof entryBody>["data"]) => {
    const body = { schema: "usl-owner-reconciliation-entry/v1" as const, sequence: entries.length + 1, previousDigest: entries.at(-1)?.digest ?? null,
      requestId: r.id, requestDigest: contractDigest(r), historical: historicalRef(h), profile: { id: profile.id, version: profile.version, digest: profile.digest, ownerId: profile.ownerId, scopeDigest: profile.scopeDigest },
      recordedAt: new Date().toISOString(), data }
    const entry = entrySchema.parse({ ...body, digest: contractDigest(body) })
    if (Buffer.byteLength(JSON.stringify(journal(profile.ownerId, [...entries, entry]))) > profile.maxJournalBytes || entries.length + 1 > profile.maxJournalEntries) throw new Stop("JOURNAL_BUDGET_EXCEEDED")
    entries = [...entries, freezeContract(entry)]; return entries.at(-1)!
  }
  const reconcile = async (historyInput: unknown, requestInput: unknown, callerSignal?: AbortSignal): Promise<Result> => {
    let h: OwnerReconciliationHistory, r: z.infer<typeof requestSchema>
    try { h = parseOwnerReconciliationHistory(historyInput); r = requestSchema.parse(contractSnapshot(requestInput)); scope() }
    catch (error) { return result("HOLD", [error instanceof Stop ? error.code : "INVALID_HISTORICAL_INPUT_OR_REQUEST"]) }
    if (callerSignal?.aborted) return result("HOLD", ["CANCELLED"])
    if (r.profileDigest !== profile.digest || r.scopeDigest !== profile.scopeDigest || h.ownerId !== profile.ownerId || h.digest !== r.expectedHistoricalDigest) return result("HOLD", ["REGISTERED_SCOPE_OR_HISTORY_PIN_MISMATCH"])
    if (!h.operation) return result("HOLD", ["HISTORICAL_OPERATION_IDENTITY_MISSING"])
    const allowed = profile.allowed.find(a => contractDigest(a.operation) === contractDigest(h.operation) && a.action === h.action && a.resourceId === h.resourceId)
    if (!allowed) return result("HOLD", ["OWNER_OPERATION_NOT_ALLOWED"])
    if (profile.statusLookup === "UNSUPPORTED") return result("HOLD", ["OWNER_STATUS_LOOKUP_UNSUPPORTED"])
    const requestDigest = contractDigest(r), prior = requests.get(r.id)
    if (prior) {
      if (prior.digest !== requestDigest) return result("HOLD", ["REQUEST_ID_REUSE"])
      if (prior.restored) return result("HOLD", [prior.observation ? "RESTORED_OBSERVATION_IS_HISTORICAL" : "UNRESOLVED_QUERY_RESERVATION"], prior.observation ?? null, true)
      if (prior.promise) return prior.promise
    }
    const knownHistory = histories.get(h.id)
    if (historicalPins.has(h.id) && historicalPins.get(h.id) !== h.digest) return result("HOLD", ["HISTORICAL_ID_REUSE"])
    const historyBytes = Buffer.byteLength(JSON.stringify(h)), reservedBytes = profile.maxResponseBytes + OVERHEAD
    const pending = pendingReservations(), used = Buffer.byteLength(JSON.stringify(journal(profile.ownerId, entries)))
    const reserved = pending.reduce((n, e) => n + (e.data.kind === "QUERY_INTENT" ? e.data.reservedBytes : 0), 0)
    if (inFlight >= profile.maxConcurrent || entries.filter(e => e.data.kind === "QUERY_INTENT").length >= profile.maxQueries ||
        used + reserved + reservedBytes + OVERHEAD > profile.maxJournalBytes || entries.length + pending.length + 2 > profile.maxJournalEntries ||
        (!knownHistory && heldHistoryBytes + historyBytes > profile.maxHistoricalBytes)) return result("HOLD", ["OWNER_QUERY_OR_JOURNAL_BUDGET_EXCEEDED"])
    if (!knownHistory) { histories.set(h.id, h); historicalPins.set(h.id, h.digest); heldHistoryBytes += historyBytes }
    const context = freezeContract({ schema: "usl-owner-status-query/v1" as const, requestId: r.id, ownerId: profile.ownerId, profileDigest: profile.digest, scopeDigest: profile.scopeDigest,
      operation: h.operation, action: h.action, resourceId: h.resourceId, effectDomain: allowed.effectDomain, historicalDigest: h.digest })
    const intent = append(r, h, { kind: "QUERY_INTENT", query: context, reservedBytes })
    const controller = new AbortController(); signals.add(controller); inFlight++
    const relay = () => controller.abort(new Stop("CANCELLED")); callerSignal?.addEventListener("abort", relay, { once: true })
    const pendingResult = Promise.resolve().then(async () => {
      let called = false, response: z.infer<typeof responseSchema> | null = null, reason: string | null = null
      const stopped = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason instanceof Stop ? controller.signal.reason : new Stop("OWNER_QUERY_TIMEOUT")), { once: true }))
      const remainingLease = Math.min(expires - lastWall, leaseMs - (lastMono - startedMono))
      const timeout = setTimeout(() => controller.abort(new Stop(remainingLease <= profile.timeoutMs ? "OWNER_SCOPE_EXPIRED" : "OWNER_QUERY_TIMEOUT")), Math.min(profile.timeoutMs, remainingLease))
      try {
        controller.signal.throwIfAborted(); scope()
        const answer = await Promise.race([Promise.resolve().then(() => { controller.signal.throwIfAborted(); scope(); called = true; return query(context, controller.signal) }), stopped])
        controller.signal.throwIfAborted(); scope()
        response = responseSchema.parse(contractSnapshot(answer, profile.maxResponseBytes))
      } catch (error) { reason = error instanceof Stop ? error.code : "OWNER_QUERY_FAILED_OR_INVALID_RESPONSE" }
      finally { clearTimeout(timeout); callerSignal?.removeEventListener("abort", relay); controller.abort(new Stop("QUERY_FINISHED")); signals.delete(controller); inFlight-- }
      const reasons: string[] = reason ? [reason] : []
      let operationComparison: z.infer<typeof observationData>["operationComparison"] = "UNKNOWN", outcome: "APPLIED" | "NOT_APPLIED" | "UNKNOWN" = "UNKNOWN",
        currentState: z.infer<typeof observationData>["currentState"] = null, stateComparison: z.infer<typeof observationData>["stateComparison"] = "UNKNOWN"
      if (response) {
        if (response.ownerId !== profile.ownerId || response.scopeDigest !== profile.scopeDigest || response.effectDomain !== allowed.effectDomain || (response.state && response.state.resourceId !== h.resourceId)) {
          reasons.push("OWNER_RESPONSE_SCOPE_MISMATCH"); response = null
        } else {
          operationComparison = profile.statusLookup === "STATE_ONLY" ? "UNSUPPORTED" : response.operation && contractDigest(response.operation) === contractDigest(h.operation) ? "MATCH" : "MISMATCH"
          if (operationComparison !== "MATCH") reasons.push("OWNER_OPERATION_STATUS_NOT_BOUND")
          if (operationComparison === "MATCH" && response.terminal && (response.outcome === "APPLIED" || response.outcome === "NOT_APPLIED")) outcome = response.outcome
          else reasons.push("OWNER_OUTCOME_UNKNOWN_OR_NONTERMINAL")
          if (response.state) {
            currentState = { resourceId: response.state.resourceId, digest: contractDigest(response.state.projection), ownerTokenDigest: response.state.token === null ? null : tokenDigest(profile.ownerId, profile.scopeDigest, h.resourceId, response.state.token) }
            stateComparison = r.expectedStateDigest === null ? "UNPINNED" : r.expectedStateDigest === currentState.digest ? "MATCH" : "DRIFT"
            if (stateComparison === "DRIFT" || (r.expectedOwnerTokenDigest !== null && r.expectedOwnerTokenDigest !== currentState.ownerTokenDigest)) reasons.push("OWNER_STATE_DRIFT")
          } else reasons.push("OWNER_CURRENT_STATE_UNAVAILABLE")
        }
      }
      const observation = append(r, h, { kind: "OBSERVATION", queryIntentDigest: intent.digest, disposition: reasons.length ? "HOLD" : "OBSERVED", reasons,
        operationComparison, outcome, stateComparison, currentState, ownerObservedAt: response?.observedAt ?? null, evidence: response?.evidence ?? [], queryCalled: called,
        ownerMutationsRequested: 0, automaticRetry: false, exactlyOnce: "NOT_CLAIMED", semanticTruth: "NOT_EVALUATED" })
      live.set(observation, { history: h, request: r }); const answer = result(reasons.length ? "HOLD" : "OBSERVED", reasons, observation)
      requests.get(r.id)!.observation = observation; return answer
    })
    requests.set(r.id, { digest: requestDigest, promise: pendingResult, restored: false }); return pendingResult
  }
  const updateSchema = z.strictObject({ schema: z.literal("usl-owner-conditional-update-plan/v1"), requestId: id, newOperation: operationSchema,
    expectedStateDigest: hash, expectedOwnerTokenDigest: hash, desiredStateDigest: hash, changeDigest: hash })
  const prepareConditionalUpdate = async (observed: OwnerReconciliationEntry, input: unknown) => {
    const captured = live.get(observed), r = updateSchema.parse(contractSnapshot(input)), reasons: string[] = []
    try { scope() } catch (error) { return freezeContract({ status: "HOLD" as const, reasons: [error instanceof Stop ? error.code : "OWNER_SCOPE_UNAVAILABLE"], ownerMutationsRequested: 0 as const }) }
    if (!captured || observed.data.kind !== "OBSERVATION" || observed.data.disposition !== "OBSERVED") reasons.push("LIVE_OWNER_OBSERVATION_REQUIRED")
    if (profile.idempotency.mode !== "OWNER_DECLARED" || profile.conditionalUpdate.mode !== "OWNER_DECLARED") reasons.push("OWNER_IDEMPOTENCY_OR_CONDITIONAL_UPDATE_UNSUPPORTED")
    if (r.newOperation.namespace !== profile.idempotency.namespace) reasons.push("IDEMPOTENCY_NAMESPACE_MISMATCH")
    if (profile.allowed.some(a => operationKey(r.newOperation) === operationKey(a.operation))) reasons.push("HISTORICAL_OPERATION_REPLAY_FORBIDDEN")
    if (reasons.length) return freezeContract({ status: "HOLD" as const, reasons, ownerMutationsRequested: 0 as const })
    const checkId = "urn:usl:owner-update-check:" + contractDigest(r).slice(7)
    const fresh = await reconcile(captured!.history, { ...captured!.request, id: checkId, expectedStateDigest: r.expectedStateDigest, expectedOwnerTokenDigest: r.expectedOwnerTokenDigest })
    if (fresh.status !== "OBSERVED" || !fresh.observation || !live.has(fresh.observation)) return freezeContract({ status: "HOLD" as const, reasons: fresh.reasons.length ? fresh.reasons : ["FRESH_OWNER_OBSERVATION_REQUIRED"], ownerMutationsRequested: 0 as const })
    try { scope() } catch (error) { return freezeContract({ status: "HOLD" as const, reasons: [error instanceof Stop ? error.code : "OWNER_SCOPE_UNAVAILABLE"], ownerMutationsRequested: 0 as const }) }
    const { schema: _, ...proposed } = r
    const body = { schema: "usl-prepared-owner-conditional-intent/v1", ...proposed, ownerId: profile.ownerId, profileVersion: profile.version, profileDigest: profile.digest, scopeDigest: profile.scopeDigest, validUntil: profile.validUntil,
      resourceId: captured!.history.resourceId, action: captured!.history.action, historicalDigest: captured!.history.digest, basedOnObservation: observed.digest, checkedObservation: fresh.observation.digest,
      idempotencyScopeDigest: profile.idempotency.scopeDigest, conditionalScopeDigest: profile.conditionalUpdate.scopeDigest,
      authorization: "SEPARATE_OWNER_APPROVAL_REQUIRED", payloadVerification: "NOT_PERFORMED", execution: "NOT_REQUESTED", exactlyOnce: "NOT_CLAIMED", ownerMutationsRequested: 0 }
    return freezeContract({ status: "OWNER_REVIEW_REQUIRED" as const, reasons: [], plan: { ...body, digest: contractDigest(body) }, ownerMutationsRequested: 0 as const })
  }
  const cliRegistration = (registrationId: string): CliReconcilerRegistration => {
    const b = profile.cliBindings.find(b => b.id === registrationId); if (!b) throw new Error("CLI owner binding is not registered")
    return Object.freeze({ id: b.id, action: b.action, hostDigest: b.hostDigest, bindingsDigest: b.bindingsDigest, timeoutMs: profile.timeoutMs, maxEvidenceBytes: profile.maxResponseBytes,
      query: async (input: Readonly<Record<string, unknown>>, signal: AbortSignal) => {
        const context = cliContext.parse(contractSnapshot(input))
        if (context.ownerId !== b.id || context.action !== b.action) throw new Error("CLI callback scope mismatch")
        const historyId = "urn:usl:cli-owner-history:" + contractDigest(context).slice(7)
        const h = histories.get(historyId) ?? createOwnerReconciliationHistory({ schema: "usl-owner-history-input/v1", id: historyId, ownerId: profile.ownerId,
          action: b.action, resourceId: b.resourceId, format: "CLI_CALLBACK_CONTEXT", document: context, sourceLocator: "urn:usl:cli-intent:" + context.intentDigest.slice(7), recordedAt: new Date().toISOString() })
        const outcome = await reconcile(h, { schema: "usl-owner-reconciliation-request/v1", id: "urn:usl:cli-owner-query:" + contractDigest(context).slice(7),
          profileDigest: profile.digest, scopeDigest: profile.scopeDigest, expectedHistoricalDigest: h.digest, expectedStateDigest: null }, signal)
        const data = outcome.observation?.data
        return freezeContract({ outcome: outcome.status === "OBSERVED" && data?.kind === "OBSERVATION" ? data.outcome : "UNKNOWN" as const,
          evidence: data?.kind === "OBSERVATION" ? [...data.evidence.map(({ locator, digest }) => ({ locator, digest })), { locator: "urn:usl:owner-reconciliation:" + outcome.observation!.digest.slice(7), digest: outcome.observation!.digest }] : [], observedAt: data?.kind === "OBSERVATION" ? data.ownerObservedAt ?? outcome.observation!.recordedAt : new Date().toISOString() })
      } })
  }
  return Object.freeze({ profile, reconcile, prepareConditionalUpdate, cliRegistration, connectCliRecovery: (id: string) => connectCliReconciler(cliRegistration(id)),
    snapshotJournal: () => journal(profile.ownerId, entries), historicalArchive: (id: string) => histories.get(id) ?? null,
    revoke: () => { revoked = true; for (const signal of signals) signal.abort(new Stop("OWNER_SCOPE_REVOKED")) } })
}
