/**
 * Receiver-local cache for compact context packets. It is deliberately not a
 * transport, authorization, freshness, or model-comprehension mechanism.
 */
import { digestJson } from "../language/digest.js"
import { expandIndexedCompactContext, indexedCompactContextSchema } from "./compact-context-indexed.js"

const DIGEST = /^sha256:[a-f0-9]{64}$/u
const MAX_TEXT_BYTES = 4 * 1024 * 1024

export interface CompactContextReceiverScope {
  readonly receiver: string
  readonly session: string
  readonly epoch: number
}

export interface CompactContextCacheOptions {
  readonly maxEntries?: number
  readonly maxBytes?: number
}

export interface CompactContextCacheDescriptor {
  readonly schema: "usl-compact-context-cache/v1"
  readonly packetSchema: "usl-agent-context-compact/v1"
  readonly receiver: string
  readonly session: string
  readonly epoch: number
  readonly planDigest: string
  readonly contextDigest: string
  readonly bytes: number
}

export interface CompactContextExpected {
  readonly planDigest: string
  readonly contextDigest: string
}

export type CompactContextCacheAccept =
  | { readonly status: "READY"; readonly delivery: "FULL" | "CACHE"; readonly text: string; readonly descriptor: CompactContextCacheDescriptor }
  | { readonly status: "NEED_FULL"; readonly reason: "INVALID_PACKET" | "CACHE_MISS" }

export interface CompactContextCache {
  /** Validate FULL against a host-trusted descriptor and store its canonical v1 text. */
  readonly accept: (scope: CompactContextReceiverScope, text: string, expected: CompactContextExpected) => CompactContextCacheAccept
  /** Return a digest only for a locally verified FULL packet in this exact scope. */
  readonly knownContextDigest: (scope: CompactContextReceiverScope, planDigest: string) => string | null
  /** Consume FULL or UNCHANGED. An UNCHANGED miss explicitly requires a one-time FULL fallback. */
  readonly receive: (scope: CompactContextReceiverScope, text: string, expected: CompactContextExpected) => CompactContextCacheAccept
  readonly invalidate: (scope: CompactContextReceiverScope) => void
  readonly clear: () => void
  readonly stats: () => Readonly<{ entries: number; bytes: number }>
}

type Full = Readonly<Record<string, unknown>> & { readonly planDigest: string; readonly contextDigest: string }
type Entry = { readonly scopeKey: string; readonly text: string; readonly descriptor: CompactContextCacheDescriptor }

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
const validDigest = (value: unknown): value is string => typeof value === "string" && DIGEST.test(value)
const validScope = (value: unknown): value is CompactContextReceiverScope => isRecord(value) && typeof value.receiver === "string" && value.receiver.length > 0 && value.receiver.length <= 1024
  && typeof value.session === "string" && value.session.length > 0 && value.session.length <= 1024
  && typeof value.epoch === "number" && Number.isSafeInteger(value.epoch) && value.epoch > 0
const scopeKey = (scope: CompactContextReceiverScope): string => JSON.stringify([scope.receiver, scope.session, scope.epoch])
const byteLength = (text: string): number => Buffer.byteLength(text, "utf8")
const immutable = <T>(value: T): T => Object.freeze(value) as T

const fullKeys = ["schema", "mode", "namespace", "planDigest", "focus", "routes", "resources", "meanings", "links", "pathStepFields", "paths", "target", "coverage", "interpretation", "contextDigest"] as const
const unchangedKeys = ["schema", "mode", "planDigest", "contextDigest"] as const
const hasExactKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
const exactObject = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => isRecord(value) && hasExactKeys(value, keys)
const validCoverage = (value: unknown): boolean => exactObject(value, ["scope", "complete", "limits", "limitsReached", "visits", "pathPolicy"])
  && value.scope === "SUPPLIED_PLAN_AND_ROUTES" && typeof value.complete === "boolean" && exactObject(value.limits, ["maxHops", "maxResources", "maxLinks", "maxVisits"])
  && Object.values(value.limits).every(Number.isSafeInteger) && Array.isArray(value.limitsReached) && value.limitsReached.every(item => item === "maxHops" || item === "maxResources" || item === "maxLinks" || item === "maxVisits")
  && typeof value.visits === "number" && Number.isSafeInteger(value.visits) && value.visits >= 0 && value.pathPolicy === "ONE_SHORTEST_WITNESS_PER_REACHED_RESOURCE"
const validInterpretation = (value: unknown): boolean => exactObject(value, ["traversal", "declarationStatus", "semanticTruth", "reachability", "execution"])
  && value.traversal === "ROLE_INCIDENCE" && value.declarationStatus === "DECLARED" && value.semanticTruth === "NOT_EVALUATED"
  && value.reachability === "NOT_OBSERVED" && value.execution === "NOT_PLANNED"
const validTarget = (value: unknown): boolean => value === null || (exactObject(value, ["resource", "status"]) && typeof value.resource === "string"
  && (value.status === "FOUND" || value.status === "NOT_FOUND_IN_SCOPE" || value.status === "NOT_FOUND_WITHIN_LIMITS"))
const validPaths = (value: unknown): boolean => Array.isArray(value) && value.every(path => exactObject(path, ["resource", "steps"]) && typeof path.resource === "string"
  && Array.isArray(path.steps) && path.steps.every(step => Array.isArray(step) && step.length === 3 && step.every(part => typeof part === "string")))
/** The host supplies this from its approved plan/query result, never from an untrusted packet. */
const validExpected = (value: unknown): value is CompactContextExpected => isRecord(value) && validDigest(value.planDigest) && validDigest(value.contextDigest)
const matchesExpected = (packet: { planDigest: string; contextDigest: string }, expected: CompactContextExpected): boolean => packet.planDigest === expected.planDigest && packet.contextDigest === expected.contextDigest

/** Rebuild the digest input in precisely compact.ts's field order; no semantic canonicalization occurs. */
const fullPacket = (text: string): { readonly full: Full; readonly bytes: number } | null => {
  if (typeof text !== "string" || byteLength(text) > MAX_TEXT_BYTES || !text.endsWith("\n")) return null
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!isRecord(raw) || !hasExactKeys(raw, fullKeys) || raw.schema !== "usl-agent-context-compact/v1" || raw.mode !== "FULL") return null
  if (!validDigest(raw.planDigest) || !validDigest(raw.contextDigest) || typeof raw.namespace !== "string" || typeof raw.focus !== "string"
    || !(raw.routes === null || (Array.isArray(raw.routes) && raw.routes.every(route => exactObject(route, ["meaning", "enter", "exit"]) && Object.values(route).every(part => typeof part === "string"))))
    || !Array.isArray(raw.resources) || !Array.isArray(raw.meanings) || !Array.isArray(raw.links)
    || !Array.isArray(raw.pathStepFields) || raw.pathStepFields.length !== 3 || raw.pathStepFields[0] !== "link" || raw.pathStepFields[1] !== "enteredRole" || raw.pathStepFields[2] !== "exitedRole"
    || !validPaths(raw.paths) || !validTarget(raw.target) || !validCoverage(raw.coverage) || !validInterpretation(raw.interpretation)) return null
  const withoutDigest = {
    schema: raw.schema, mode: raw.mode, namespace: raw.namespace, planDigest: raw.planDigest, focus: raw.focus,
    routes: raw.routes, resources: raw.resources, meanings: raw.meanings, links: raw.links,
    pathStepFields: raw.pathStepFields, paths: raw.paths, target: raw.target, coverage: raw.coverage, interpretation: raw.interpretation,
  }
  if (digestJson(withoutDigest) !== raw.contextDigest) return null
  // The sender emits this exact compact serialization. Reject formatting variants so stored bytes are unambiguous.
  if (`${JSON.stringify({ ...withoutDigest, contextDigest: raw.contextDigest })}\n` !== text) return null
  return { full: immutable(raw) as Full, bytes: byteLength(text) }
}

const unchangedPacket = (text: string): { readonly planDigest: string; readonly contextDigest: string } | null => {
  if (typeof text !== "string" || byteLength(text) > MAX_TEXT_BYTES || !text.endsWith("\n")) return null
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!isRecord(raw) || !hasExactKeys(raw, unchangedKeys) || raw.schema !== "usl-agent-context-compact/v1" || raw.mode !== "UNCHANGED"
    || !validDigest(raw.planDigest) || !validDigest(raw.contextDigest)) return null
  return `${JSON.stringify(raw)}\n` === text ? { planDigest: raw.planDigest, contextDigest: raw.contextDigest } : null
}

export const createCompactContextCache = (options: CompactContextCacheOptions = {}): CompactContextCache => {
  const maxEntries = options.maxEntries ?? 64, maxBytes = options.maxBytes ?? 1024 * 1024
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096 || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_TEXT_BYTES) throw new Error("invalid compact context cache limits")
  const entries = new Map<string, Entry>()
  let bytes = 0
  const canonicalText = (text: string) => {
    if (typeof text !== "string" || !text.startsWith(`{"schema":"${indexedCompactContextSchema}",`)) return text
    try { return expandIndexedCompactContext(text, maxBytes) } catch { return "" }
  }
  const key = (scope: CompactContextReceiverScope, digest: string) => `${scopeKey(scope)}\u0000${digest}`
  const remove = (entryKey: string) => { const entry = entries.get(entryKey); if (entry) { entries.delete(entryKey); bytes -= entry.descriptor.bytes } }
  const descriptor = (scope: CompactContextReceiverScope, full: Full, size: number): CompactContextCacheDescriptor => immutable({
    schema: "usl-compact-context-cache/v1", packetSchema: "usl-agent-context-compact/v1", receiver: scope.receiver, session: scope.session,
    epoch: scope.epoch, planDigest: full.planDigest, contextDigest: full.contextDigest, bytes: size,
  })
  const store = (scope: CompactContextReceiverScope, text: string, full: Full, size: number): CompactContextCacheAccept => {
    if (!validScope(scope) || size > maxBytes) return { status: "NEED_FULL", reason: "INVALID_PACKET" }
    const entryKey = key(scope, full.contextDigest); remove(entryKey)
    while (entries.size >= maxEntries || bytes + size > maxBytes) { const oldest = entries.keys().next().value as string | undefined; if (oldest === undefined) return { status: "NEED_FULL", reason: "INVALID_PACKET" }; remove(oldest) }
    const value: Entry = immutable({ scopeKey: scopeKey(scope), text, descriptor: descriptor(scope, full, size) })
    entries.set(entryKey, value); bytes += size
    return { status: "READY", delivery: "FULL", text: value.text, descriptor: value.descriptor }
  }
  const verifiedEntry = (scope: CompactContextReceiverScope, planDigest: string, contextDigest: string): Entry | null => {
    if (!validScope(scope) || !validDigest(planDigest) || !validDigest(contextDigest)) return null
    const entryKey = key(scope, contextDigest), entry = entries.get(entryKey)
    if (!entry || entry.descriptor.planDigest !== planDigest) return null
    const parsed = fullPacket(entry.text)
    if (!parsed || parsed.full.planDigest !== planDigest || parsed.full.contextDigest !== contextDigest || parsed.bytes !== entry.descriptor.bytes) { remove(entryKey); return null }
    // LRU touch only after integrity verification.
    entries.delete(entryKey); entries.set(entryKey, entry)
    return entry
  }
  const accept = (scope: CompactContextReceiverScope, text: string, expected: CompactContextExpected): CompactContextCacheAccept => {
    if (!validExpected(expected)) return { status: "NEED_FULL", reason: "INVALID_PACKET" }
    const canonical = canonicalText(text), full = fullPacket(canonical)
    return full === null || !matchesExpected(full.full, expected) ? { status: "NEED_FULL", reason: "INVALID_PACKET" } : store(scope, canonical, full.full, full.bytes)
  }
  const cache: CompactContextCache = {
    accept,
    knownContextDigest: (scope, planDigest) => {
      if (!validScope(scope) || !validDigest(planDigest)) return null
      for (const entry of entries.values()) if (entry.scopeKey === scopeKey(scope) && entry.descriptor.planDigest === planDigest && verifiedEntry(scope, planDigest, entry.descriptor.contextDigest)) return entry.descriptor.contextDigest
      return null
    },
    receive: (scope, text, expected) => {
      if (!validExpected(expected)) return { status: "NEED_FULL", reason: "INVALID_PACKET" }
      const canonical = canonicalText(text), full = fullPacket(canonical)
      if (full !== null) return matchesExpected(full.full, expected) ? store(scope, canonical, full.full, full.bytes) : { status: "NEED_FULL", reason: "INVALID_PACKET" }
      const unchanged = unchangedPacket(text)
      if (unchanged === null) return { status: "NEED_FULL", reason: "INVALID_PACKET" }
      if (!matchesExpected(unchanged, expected)) return { status: "NEED_FULL", reason: "CACHE_MISS" }
      const entry = verifiedEntry(scope, unchanged.planDigest, unchanged.contextDigest)
      return entry === null ? { status: "NEED_FULL", reason: "CACHE_MISS" }
        : { status: "READY", delivery: "CACHE", text: entry.text, descriptor: entry.descriptor }
    },
    invalidate: (scope) => { if (!validScope(scope)) return; for (const [entryKey, entry] of entries) if (entry.scopeKey === scopeKey(scope)) remove(entryKey) },
    clear: () => { entries.clear(); bytes = 0 },
    stats: () => immutable({ entries: entries.size, bytes }),
  }
  return Object.freeze(cache)
}
