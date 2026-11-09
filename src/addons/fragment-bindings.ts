/** CP08: pinned source-text anchors and exhaustive, owner-scoped exact re-anchoring. */
import { createHash } from "node:crypto"
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"

const MAX_SOURCE = 16 * 1024 * 1024, MAX_QUOTE = 64 * 1024, META = 4 * 1024 * 1024
const id = contractIri.max(512), count = z.number().int().nonnegative().max(MAX_SOURCE)
const unicode = z.string().refine(s => Buffer.from(s, "utf8").toString("utf8") === s, "unpaired Unicode surrogate")
const quoteText = unicode.refine(s => Buffer.byteLength(s) <= MAX_QUOTE, "quote byte budget exceeded")
export const FRAGMENT_TEXT_PROFILE = Object.freeze({ id: "urn:usl:fragment-profile:utf8-exact-grapheme:v1", normalization: "IDENTITY_UTF8",
  positions: "UNICODE_CODE_POINTS", boundaries: "INTL_GRAPHEME", rendering: "SOURCE_TEXT_NOT_RENDERED_MARKUP" } as const)
const profileSchema = z.strictObject({ id: z.literal(FRAGMENT_TEXT_PROFILE.id), normalization: z.literal("IDENTITY_UTF8"), positions: z.literal("UNICODE_CODE_POINTS"),
  boundaries: z.literal("INTL_GRAPHEME"), rendering: z.literal("SOURCE_TEXT_NOT_RENDERED_MARKUP") })
export const fragmentSourcePinSchema = z.strictObject({ ownerNamespace: id, sourceId: id, revisionId: id, representationId: id,
  mediaType: z.enum(["text/plain", "text/markdown"]), byteDigest: contractHash, byteLength: count })
export type FragmentSourcePin = Readonly<z.infer<typeof fragmentSourcePinSchema>>
const position = z.strictObject({ type: z.literal("TextPositionSelector"), start: count, end: count }).refine(p => p.start < p.end, "empty or reversed text selection")
const bytesRange = z.strictObject({ start: count, end: count, digest: contractHash }).refine(p => p.start < p.end, "empty byte selection")
const quote = z.strictObject({ type: z.literal("TextQuoteSelector"), exact: quoteText.refine(s => s.length > 0), prefix: quoteText, suffix: quoteText })
const anchorBody = z.strictObject({ schema: z.literal("usl-fragment-anchor/v1"), id, ownerNamespace: id, profile: profileSchema,
  origin: z.strictObject({ source: fragmentSourcePinSchema, position, bytes: bytesRange }), quote,
  provenance: z.array(id).min(1).max(64), authority: z.literal("NOT_GRANTED") })
const anchorSchema = anchorBody.extend({ digest: contractHash })
export type FragmentAnchor = Readonly<z.infer<typeof anchorSchema>>
export const fragmentByteDigest = (bytes: Uint8Array): string => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const runtime = () => ({ node: process.versions.node, icu: process.versions.icu ?? "UNKNOWN", unicode: process.versions.unicode ?? "UNKNOWN",
  segmenterLocale: typeof Intl.Segmenter === "function" ? new Intl.Segmenter("und", { granularity: "grapheme" }).resolvedOptions().locale : "UNAVAILABLE" })
class Held extends Error { constructor(readonly code: string) { super(code) } }
function fail(code: string): never { throw new Held(code) }
type Step = (n?: number) => void
const scalars = (s: string) => Array.from(s)
const scalarBytes = (point: number) => point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4

/** Every boundary keeps code-point, UTF-16 and raw UTF-8 positions distinct. */
function* characters(text: string, step: Step) {
  if (typeof Intl.Segmenter !== "function") fail("GRAPHEME_PROCESSOR_UNAVAILABLE")
  const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" })
  let cp = 0, byte = 0
  for (const segment of segmenter.segment(text)) {
    step(); let offset = 0
    for (const value of segment.segment) {
      step(); const point = value.codePointAt(0)!, start = segment.index + offset, byteStart = byte
      offset += value.length; byte += scalarBytes(point); cp++
      yield { value, point, cp, start, end: segment.index + offset, byteStart, byteEnd: byte,
        graphemeStart: offset === value.length, graphemeEnd: offset === segment.segment.length }
    }
  }
}
function snapshot(pin: FragmentSourcePin, input: Uint8Array, maximum: number) {
  if (!(input instanceof Uint8Array) || input.byteLength > maximum || input.byteLength !== pin.byteLength) fail("SOURCE_BYTE_LENGTH_MISMATCH")
  const bytes = Buffer.from(input)
  if (fragmentByteDigest(bytes) !== pin.byteDigest) fail("SOURCE_BYTE_DIGEST_MISMATCH")
  let text: string
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) } catch { return fail("SOURCE_INVALID_UTF8") }
  return { bytes, text }
}
function window(text: string, start: number, end: number, prefix: number, suffix: number, step: Step) {
  const first = Math.max(0, start - prefix), last = end + suffix, requested = new Set([first, start, end, last])
  const points = new Map<number, { utf16: number; byte: number; boundary: boolean }>([[0, { utf16: 0, byte: 0, boundary: true }]])
  let total = 0, final = { utf16: 0, byte: 0, boundary: true }
  for (const item of characters(text, step)) {
    total = item.cp; final = { utf16: item.end, byte: item.byteEnd, boundary: item.graphemeEnd }
    if (requested.has(total)) points.set(total, final)
  }
  if (start >= end || end > total || !points.get(start)?.boundary || !points.get(end)?.boundary) fail("RANGE_OR_GRAPHEME_BOUNDARY_MISMATCH")
  const begin = points.get(start)!, finish = points.get(end)!, before = points.get(first)!, after = last > total ? final : points.get(last)!
  return { exact: text.slice(begin.utf16, finish.utf16), prefix: text.slice(before.utf16, begin.utf16), suffix: text.slice(finish.utf16, after.utf16),
    bytes: { start: begin.byte, end: finish.byte }, codePoints: total }
}

/** Requires independent source/revision/byte pins and actual source bytes. Never searches or reads a locator. */
export function createFragmentAnchor(input: unknown, bytes: Uint8Array) {
  const r = z.strictObject({ schema: z.literal("usl-fragment-anchor-input/v1"), id, source: fragmentSourcePinSchema, position,
    provenance: z.array(id).min(1).max(64), contextCodePoints: z.number().int().nonnegative().max(1024).default(32),
    maxSourceBytes: z.number().int().positive().max(MAX_SOURCE).default(1024 * 1024), maxSteps: z.number().int().positive().max(128 * 1024 * 1024).default(32 * 1024 * 1024),
    timeoutMs: z.number().int().positive().max(60_000).default(15_000) }).parse(contractSnapshot(input, META))
  const end = performance.now() + r.timeoutMs; let steps = 0
  const step: Step = (n = 1) => { steps += n; if (steps > r.maxSteps) fail("STEP_BUDGET"); if (performance.now() >= end) fail("DEADLINE") }
  step(); const source = snapshot(r.source, bytes, r.maxSourceBytes); step()
  const selected = window(source.text, r.position.start, r.position.end, r.contextCodePoints, r.contextCodePoints, step)
  const body = anchorBody.parse({ schema: "usl-fragment-anchor/v1", id: r.id, ownerNamespace: r.source.ownerNamespace, profile: FRAGMENT_TEXT_PROFILE,
    origin: { source: r.source, position: r.position, bytes: { ...selected.bytes, digest: fragmentByteDigest(source.bytes.subarray(selected.bytes.start, selected.bytes.end)) } },
    quote: { type: "TextQuoteSelector", exact: selected.exact, prefix: selected.prefix, suffix: selected.suffix }, provenance: r.provenance, authority: "NOT_GRANTED" })
  step(); return freezeContract({ ...body, digest: contractDigest(body) })
}
export function parseFragmentAnchor(input: unknown): FragmentAnchor {
  const a = anchorSchema.parse(contractSnapshot(input, META)), { digest, ...body } = a
  if (a.ownerNamespace !== a.origin.source.ownerNamespace || contractDigest(body) !== digest ||
      a.origin.bytes.end > a.origin.source.byteLength || a.origin.position.end > a.origin.source.byteLength ||
      a.origin.position.end - a.origin.position.start !== scalars(a.quote.exact).length || fragmentByteDigest(Buffer.from(a.quote.exact)) !== a.origin.bytes.digest ||
      Buffer.byteLength(a.quote.exact) !== a.origin.bytes.end - a.origin.bytes.start) fail("ANCHOR_CONTRACT_MISMATCH")
  return freezeContract(a)
}
function verifyOrigin(a: FragmentAnchor, source: ReturnType<typeof snapshot>, step: Step) {
  const found = window(source.text, a.origin.position.start, a.origin.position.end, scalars(a.quote.prefix).length, scalars(a.quote.suffix).length, step)
  if (found.exact !== a.quote.exact || found.prefix !== a.quote.prefix || found.suffix !== a.quote.suffix ||
      found.bytes.start !== a.origin.bytes.start || found.bytes.end !== a.origin.bytes.end) fail("ORIGIN_SELECTOR_MISMATCH")
}

const sourceEntry = z.strictObject({ key: id, pin: fragmentSourcePinSchema })
const descriptorSchema = z.strictObject({ id, ownerNamespace: id, digest: contractHash })
export type FragmentReaderDescriptor = Readonly<z.infer<typeof descriptorSchema>>
export interface FragmentReadContext {
  readonly source: Readonly<z.infer<typeof sourceEntry>>
  readonly ownerNamespace: string; readonly policyDigest: string; readonly scopeDigest: string; readonly readerDigest: string
  readonly maxBytes: number; readonly purpose: "ORIGIN" | "CANDIDATE" | "READ_MATCH"
}
export interface FragmentReader {
  readonly descriptor: FragmentReaderDescriptor
  /** null means unavailable; unknown revision must not be replaced with the requested revision. */
  readonly readSource: (context: FragmentReadContext, signal: AbortSignal) => Promise<null | { readonly source: FragmentSourcePin | null; readonly bytes: Uint8Array }>
}
const policyBody = z.strictObject({ schema: z.literal("usl-fragment-resolver-policy/v1"), id, version: z.number().int().positive().max(1_000_000), ownerNamespace: id,
  scopeDigest: contractHash, reader: descriptorSchema, validFrom: z.iso.datetime({ offset: false }), validUntil: z.iso.datetime({ offset: false }),
  sources: z.array(sourceEntry).min(1).max(128), anchors: z.array(z.strictObject({ id, digest: contractHash, originKey: id })).min(1).max(256),
  maxSourceBytes: z.number().int().positive().max(MAX_SOURCE).default(1024 * 1024), maxRequests: z.number().int().positive().max(256).default(32),
  maxReadCalls: z.number().int().positive().max(1024).default(128), maxReadBytes: z.number().int().positive().max(512 * 1024 * 1024).default(64 * 1024 * 1024),
  maxSteps: z.number().int().positive().max(128 * 1024 * 1024).default(32 * 1024 * 1024), maxMatches: z.number().int().positive().max(1024).default(128),
  maxReportBytes: z.number().int().min(8192).max(1024 * 1024).default(256 * 1024), timeoutMs: z.number().int().positive().max(60_000).default(15_000) })
export type FragmentResolverPolicy = Readonly<z.infer<typeof policyBody> & { readonly digest: string }>
export function createFragmentResolverPolicy(input: unknown): FragmentResolverPolicy {
  const p = policyBody.parse(contractSnapshot(input, META))
  if (Date.parse(p.validFrom) >= Date.parse(p.validUntil) || p.reader.ownerNamespace !== p.ownerNamespace ||
      p.sources.some(s => s.pin.ownerNamespace !== p.ownerNamespace || s.pin.byteLength > p.maxSourceBytes) ||
      p.anchors.some(a => !p.sources.some(s => s.key === a.originKey)) || new Set(p.sources.map(s => s.key)).size !== p.sources.length ||
      new Set(p.sources.map(s => contractDigest(s.pin))).size !== p.sources.length || new Set(p.anchors.map(a => a.id)).size !== p.anchors.length) fail("INVALID_OWNER_SCOPE")
  p.sources.sort((a, b) => a.key < b.key ? -1 : 1); p.anchors.sort((a, b) => a.id < b.id ? -1 : 1)
  return freezeContract({ ...p, digest: contractDigest(p) })
}
const requestSchema = z.strictObject({ schema: z.literal("usl-fragment-search/v1"), id, policyDigest: contractHash, scopeDigest: contractHash,
  expectedAnchorDigest: contractHash, sourceKeys: z.array(id).min(1).max(128) })
type Request = z.infer<typeof requestSchema>
const candidateBody = z.strictObject({ fragmentId: id, originAnchorDigest: contractHash, sourceKey: id, sourcePinDigest: contractHash, position, bytes: bytesRange,
  sourceRelation: z.enum(["SAME_SOURCE_ID", "OTHER_REGISTERED_SOURCE"]), identity: z.literal("NOT_ASSERTED_BY_MATCH") })
export type FragmentCandidate = Readonly<z.infer<typeof candidateBody> & { readonly id: string; readonly digest: string }>
type Usage = { requests: number; readReservations: number; readCalls: number; reservedReadBytes: number; chargedReadBytes: number; actualReadBytes: number; steps: number }
type SourceObservation = { readonly key: string; readonly pin: FragmentSourcePin; readonly role: "ORIGIN" | "CANDIDATE"; readonly status: "BYTES_MATCH" | "HOLD" }
export interface FragmentSearchResult {
  readonly schema: "usl-fragment-observation/v1"; readonly status: "MATCHED" | "MISSING" | "AMBIGUOUS" | "HOLD"
  readonly anchor: { readonly id: string; readonly digest: string } | null
  readonly policy: { readonly id: string; readonly version: number; readonly digest: string; readonly scopeDigest: string }
  readonly request: { readonly id: string; readonly digest: string; readonly searchScopeDigest: string; readonly sources: number } | null
  readonly observedAt: string; readonly complete: boolean; readonly originVerification: "BYTES_AND_SELECTOR_MATCH" | "NOT_VERIFIED"
  readonly reasons: readonly string[]; readonly candidates: readonly FragmentCandidate[]; readonly sources: readonly SourceObservation[]
  readonly runtime: ReturnType<typeof runtime>; readonly usage: Readonly<Usage>; readonly excludedBoundaryMatches: number
  readonly identity: "NOT_ASSERTED_BY_MATCH"; readonly authority: "NOT_GRANTED"; readonly automaticRetry: false; readonly outputTruncated: boolean; readonly digest: string
}

/** KMP over Unicode scalars; a bounded ring retains only the matched window's offsets/boundaries. */
function matches(a: FragmentAnchor, source: ReturnType<typeof snapshot>, entry: z.infer<typeof sourceEntry>, step: Step, emit: (c: FragmentCandidate) => void, excluded: () => void) {
  const prefix = scalars(a.quote.prefix).length, exact = scalars(a.quote.exact).length
  const pattern = scalars(a.quote.prefix + a.quote.exact + a.quote.suffix).map(s => s.codePointAt(0)!), failure = new Uint32Array(pattern.length)
  for (let i = 1, j = 0; i < pattern.length; i++) { step(); while (j && pattern[i] !== pattern[j]) { step(); j = failure[j - 1]! } if (pattern[i] === pattern[j]) j++; failure[i] = j }
  const size = pattern.length + 1, byteOffsets = new Uint32Array(size), boundaries = new Uint8Array(size); boundaries[0] = 1
  let matched = 0
  for (const c of characters(source.text, step)) {
    byteOffsets[c.cp % size] = c.byteEnd; boundaries[c.cp % size] = c.graphemeEnd ? 1 : 0
    while (matched && c.point !== pattern[matched]) { step(); matched = failure[matched - 1]! }
    step(); if (c.point === pattern[matched]) matched++
    if (matched === pattern.length) {
      const start = c.cp - pattern.length + prefix, end = start + exact
      if (boundaries[start % size] && boundaries[end % size]) {
        const body = candidateBody.parse({ fragmentId: a.id, originAnchorDigest: a.digest, sourceKey: entry.key, sourcePinDigest: contractDigest(entry.pin),
          position: { type: "TextPositionSelector", start, end }, bytes: { start: byteOffsets[start % size], end: byteOffsets[end % size], digest: a.origin.bytes.digest },
          sourceRelation: a.origin.source.sourceId === entry.pin.sourceId ? "SAME_SOURCE_ID" : "OTHER_REGISTERED_SOURCE", identity: "NOT_ASSERTED_BY_MATCH" })
        const digest = contractDigest(body); emit(freezeContract({ ...body, id: "urn:usl:fragment-match:" + digest.slice(7), digest }))
      } else excluded()
      matched = failure[matched - 1]!
    }
  }
}

/** Registers a read-only owner port. JSON policy/anchor/observation data never installs a transport. */
export function createFragmentResolver(policyInput: unknown, reader: FragmentReader, clocks: { readonly wallNow?: () => number; readonly monotonicNow?: () => number } = {}) {
  const raw = z.object({ digest: contractHash }).passthrough().parse(contractSnapshot(policyInput, META)), { digest, ...body } = raw
  const policy = createFragmentResolverPolicy(body), descriptor = descriptorSchema.parse(contractSnapshot(reader.descriptor)), readSource = reader.readSource
  if (policy.digest !== digest || contractDigest(descriptor) !== contractDigest(policy.reader) || typeof readSource !== "function") fail("OWNER_READER_REGISTRATION_MISMATCH")
  const read = readSource.bind(reader)
  const wall = clocks.wallNow ?? Date.now, mono = clocks.monotonicNow ?? (() => performance.now()), startedWall = wall(), startedMono = mono(), expires = Date.parse(policy.validUntil), registeredRealTime = performance.now()
  let lastWall = startedWall, lastMono = startedMono, revoked = false, busy = false
  const usage: Usage = { requests: 0, readReservations: 0, readCalls: 0, reservedReadBytes: 0, chargedReadBytes: 0, actualReadBytes: 0, steps: 0 }, controllers = new Set<AbortController>()
  const requests = new Map<string, { digest: string; promise: Promise<FragmentSearchResult> }>()
  const live = new WeakMap<object, { anchor: FragmentAnchor; candidates: readonly FragmentCandidate[] }>()
  const scope = () => {
    if (revoked) fail("OWNER_SCOPE_REVOKED")
    const nowWall = wall(), nowMono = mono()
    if (![nowWall, nowMono, startedWall, startedMono].every(Number.isFinite) || nowWall < lastWall || nowMono < lastMono) fail("OWNER_CLOCK_REGRESSION")
    lastWall = nowWall; lastMono = nowMono
    if (nowWall < Date.parse(policy.validFrom)) fail("OWNER_SCOPE_NOT_YET_VALID")
    if (nowWall >= expires || nowMono - startedMono >= expires - startedWall || performance.now() - registeredRealTime >= expires - startedWall) fail("OWNER_SCOPE_EXPIRED")
  }
  const report = (a: FragmentAnchor | null, r: Request | null, status: FragmentSearchResult["status"], reasons: string[], candidates: FragmentCandidate[] = [],
    sources: SourceObservation[] = [], originVerified = false, excluded = 0): FragmentSearchResult => {
    const data = { schema: "usl-fragment-observation/v1" as const, status, anchor: a ? { id: a.id, digest: a.digest } : null,
      policy: { id: policy.id, version: policy.version, digest: policy.digest, scopeDigest: policy.scopeDigest },
      request: r ? { id: r.id, digest: contractDigest(r), searchScopeDigest: contractDigest(r.sourceKeys), sources: r.sourceKeys.length } : null,
      observedAt: new Date().toISOString(), complete: status !== "HOLD", originVerification: originVerified ? "BYTES_AND_SELECTOR_MATCH" as const : "NOT_VERIFIED" as const,
      reasons, candidates, sources, runtime: runtime(), usage: { ...usage }, excludedBoundaryMatches: excluded,
      identity: "NOT_ASSERTED_BY_MATCH" as const, authority: "NOT_GRANTED" as const, automaticRetry: false as const, outputTruncated: false }
    if (Buffer.byteLength(JSON.stringify(data)) > policy.maxReportBytes) {
      data.status = "HOLD"; data.complete = false; data.reasons = ["REPORT_BYTE_BUDGET"]; data.candidates = []; data.sources = []; data.outputTruncated = true
    }
    return freezeContract({ ...data, digest: contractDigest(data) })
  }
  const operation = async <T>(signal: AbortSignal | undefined, task: (check: () => void, step: Step, controller: AbortController) => Promise<T>) => {
    scope(); if (busy) fail("OWNER_READER_BUSY"); if (signal?.aborted) fail("CANCELLED")
    busy = true; const controller = new AbortController(), start = mono(), operationRealTime = performance.now(); controllers.add(controller)
    const abort = () => controller.abort(new Held("CANCELLED")); signal?.addEventListener("abort", abort, { once: true })
    const lease = Math.min(expires - lastWall, expires - startedWall - (lastMono - startedMono)), timeout = Math.min(policy.timeoutMs, lease)
    const timer = setTimeout(() => controller.abort(new Held(lease <= policy.timeoutMs ? "OWNER_SCOPE_EXPIRED" : "DEADLINE")), timeout)
    const check = () => { scope(); if (controller.signal.aborted) throw controller.signal.reason instanceof Held ? controller.signal.reason : new Held("CANCELLED"); if (mono() - start >= policy.timeoutMs || performance.now() - operationRealTime >= policy.timeoutMs) fail("DEADLINE") }
    const step: Step = (n = 1) => { usage.steps += n; if (usage.steps > policy.maxSteps) fail("STEP_BUDGET"); check() }
    try { check(); const value = await task(check, step, controller); check(); return value }
    finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); controller.abort(new Held("OPERATION_FINISHED")); controllers.delete(controller); busy = false }
  }
  const load = async (entry: z.infer<typeof sourceEntry>, purpose: FragmentReadContext["purpose"], check: () => void, controller: AbortController) => {
    check()
    if (usage.readReservations >= policy.maxReadCalls || usage.chargedReadBytes + entry.pin.byteLength > policy.maxReadBytes) fail("READ_BUDGET")
    usage.readReservations++; usage.reservedReadBytes += entry.pin.byteLength; usage.chargedReadBytes += entry.pin.byteLength
    const context = freezeContract({ source: entry, ownerNamespace: policy.ownerNamespace, policyDigest: policy.digest, scopeDigest: policy.scopeDigest,
      readerDigest: descriptor.digest, maxBytes: Math.min(policy.maxSourceBytes, entry.pin.byteLength), purpose })
    let listener: (() => void) | undefined
    try {
      const stopped = new Promise<never>((_, reject) => { listener = () => reject(controller.signal.reason); controller.signal.addEventListener("abort", listener, { once: true }) })
      const value = await Promise.race([Promise.resolve().then(() => { check(); usage.readCalls++; return read(context, controller.signal) }), stopped]); check()
      if (value === null) fail("SOURCE_UNAVAILABLE")
      if (!value || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) || Object.getOwnPropertySymbols(value).length ||
          Object.keys(value).sort().join(",") !== "bytes,source" || Object.values(Object.getOwnPropertyDescriptors(value)).some(d => !Object.hasOwn(d, "value"))) fail("SOURCE_RESPONSE_INVALID")
      if (value.source === null) fail("SOURCE_REVISION_UNKNOWN")
      const actual = fragmentSourcePinSchema.parse(contractSnapshot(value.source))
      if (contractDigest(actual) !== contractDigest(entry.pin)) fail("SOURCE_IDENTITY_OR_REVISION_MISMATCH")
      if (!(value.bytes instanceof Uint8Array)) fail("SOURCE_RESPONSE_INVALID")
      usage.actualReadBytes += value.bytes.byteLength
      usage.chargedReadBytes += Math.max(0, value.bytes.byteLength - entry.pin.byteLength)
      if (usage.chargedReadBytes > policy.maxReadBytes) fail("READ_BYTE_BUDGET")
      const captured = snapshot(entry.pin, value.bytes, policy.maxSourceBytes); check(); return captured
    } catch (error) { if (error instanceof Held) throw error; return fail("SOURCE_READ_FAILED") }
    finally { if (listener) controller.signal.removeEventListener("abort", listener) }
  }
  const search = async (anchorInput: unknown, requestInput: unknown, signal?: AbortSignal): Promise<FragmentSearchResult> => {
    let a: FragmentAnchor | null = null, r: Request | null = null
    try {
      a = parseFragmentAnchor(anchorInput); r = requestSchema.parse(contractSnapshot(requestInput)); r.sourceKeys.sort(); scope()
      if (new Set(r.sourceKeys).size !== r.sourceKeys.length) fail("DUPLICATE_SOURCE_SELECTION")
      const allowed = policy.anchors.find(entry => entry.id === a!.id && entry.digest === a!.digest), origin = policy.sources.find(s => s.key === allowed?.originKey)
      if (!allowed || !origin || a.ownerNamespace !== policy.ownerNamespace || contractDigest(a.origin.source) !== contractDigest(origin.pin) ||
          r.policyDigest !== policy.digest || r.scopeDigest !== policy.scopeDigest || r.expectedAnchorDigest !== a.digest || r.sourceKeys.some(key => !policy.sources.some(s => s.key === key))) fail("OWNER_SCOPE_OR_ANCHOR_PIN_MISMATCH")
      if (signal?.aborted) fail("CANCELLED")
      const fingerprint = contractDigest({ anchorDigest: a.digest, request: r }), prior = requests.get(r.id)
      if (prior) { if (prior.digest !== fingerprint) fail("REQUEST_ID_REUSE"); return prior.promise }
      if (usage.requests >= policy.maxRequests) fail("REQUEST_BUDGET")
      usage.requests++
      const anchor = a, request = freezeContract(r), candidates: FragmentCandidate[] = [], sources: SourceObservation[] = []
      let originVerified = false, excluded = 0
      const pending = Promise.resolve().then(async () => {
        try {
          return await operation(signal, async (check, step, controller) => {
            let original: ReturnType<typeof snapshot>
            try { original = await load(origin, "ORIGIN", check, controller); verifyOrigin(anchor, original, step); originVerified = true; sources.push({ ...origin, role: "ORIGIN", status: "BYTES_MATCH" }) }
            catch (error) { sources.push({ ...origin, role: "ORIGIN", status: "HOLD" }); throw error }
            for (const key of request.sourceKeys) {
              const entry = policy.sources.find(s => s.key === key)!
              let captured: ReturnType<typeof snapshot>
              try { captured = key === origin.key ? original : await load(entry, "CANDIDATE", check, controller); sources.push({ ...entry, role: "CANDIDATE", status: "BYTES_MATCH" }) }
              catch (error) { sources.push({ ...entry, role: "CANDIDATE", status: "HOLD" }); throw error }
              matches(anchor, captured, entry, step, candidate => { if (candidates.length >= policy.maxMatches) fail("MATCH_BUDGET"); candidates.push(candidate) }, () => { excluded++ })
            }
            check(); const result = report(anchor, request, candidates.length === 0 ? "MISSING" : candidates.length === 1 ? "MATCHED" : "AMBIGUOUS", [], candidates, sources, true, excluded)
            if (result.complete && candidates.length) live.set(result, { anchor, candidates: result.candidates })
            return result
          })
        } catch (error) { return report(anchor, request, "HOLD", [error instanceof Held ? error.code : "SEARCH_FAILED"], candidates, sources, originVerified, excluded) }
      })
      requests.set(r.id, { digest: fingerprint, promise: pending }); return pending
    } catch (error) { return report(a, r, "HOLD", [error instanceof Held ? error.code : "INVALID_ANCHOR_OR_REQUEST"]) }
  }
  const readMatch = async (observation: FragmentSearchResult, candidateId: string, signal?: AbortSignal) => {
    try {
      scope(); const saved = live.get(observation), candidate = saved?.candidates.find(c => c.id === candidateId)
      if (!saved || !candidate) fail("LIVE_MATCH_SELECTION_REQUIRED")
      if (usage.requests >= policy.maxRequests) fail("REQUEST_BUDGET"); usage.requests++
      return await operation(signal, async (check, _step, controller) => {
        const entry = policy.sources.find(s => s.key === candidate!.sourceKey)!, captured = await load(entry, "READ_MATCH", check, controller)
        const selected = captured.bytes.subarray(candidate!.bytes.start, candidate!.bytes.end)
        if (fragmentByteDigest(selected) !== candidate!.bytes.digest) fail("MATCH_BYTES_CHANGED")
        const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(selected)
        if (text !== saved!.anchor.quote.exact) fail("MATCH_QUOTE_CHANGED")
        check(); const body = { schema: "usl-fragment-read/v1", status: "READ" as const, fragmentId: saved!.anchor.id, originAnchorDigest: saved!.anchor.digest,
          observationDigest: observation.digest, candidate, source: entry.pin, text, usage: { ...usage }, verification: "EXACT_BYTES_AND_QUOTE_ONLY",
          identity: "NOT_ASSERTED_BY_MATCH", authority: "NOT_GRANTED", automaticRetry: false }
        if (Buffer.byteLength(JSON.stringify(body)) > policy.maxReportBytes) fail("REPORT_BYTE_BUDGET")
        return freezeContract({ ...body, digest: contractDigest(body) })
      })
    } catch (error) { return freezeContract({ schema: "usl-fragment-read/v1", status: "HOLD" as const, reasons: [error instanceof Held ? error.code : "MATCH_READ_FAILED"],
      authority: "NOT_GRANTED" as const, automaticRetry: false as const, usage: { ...usage } }) }
  }
  return Object.freeze({ policy, search, readMatch, usage: () => freezeContract({ ...usage }), revoke: () => { revoked = true; for (const c of controllers) c.abort(new Held("OWNER_SCOPE_REVOKED")) } })
}
