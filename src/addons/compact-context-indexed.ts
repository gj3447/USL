import { Either } from "effect"
import { compactAgentContext, ContextDeliveryError, type CompactContextOptions, type FullCompactContext } from "../language/compact.js"
import { digestJson } from "../language/digest.js"
import type { SemanticPlan } from "../language/model.js"
import type { NavigationQuery } from "../language/navigation.js"

export type IndexedCompactContextOptions = Pick<CompactContextOptions, "maxBytes" | "knownContextDigest">

export const indexedCompactContextSchema = "usl-agent-context-compact/v2"
const maxContextBytes = 4 * 1024 * 1024
const bodyFields = ["namespace", "planDigest", "focus", "routes", "resources", "meanings", "links", "paths", "target", "coverage"] as const
const pathStepFields = ["link", "enteredRole", "exitedRole"] as const
const interpretation = {
  traversal: "ROLE_INCIDENCE", declarationStatus: "DECLARED", semanticTruth: "NOT_EVALUATED",
  reachability: "NOT_OBSERVED", execution: "NOT_PLANNED",
} as const
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }
const isObject = (value: Json | undefined): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value)
const exactFields = (value: JsonObject, fields: readonly string[]) =>
  Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key))
const jsonBytes = (value: Json) => Buffer.byteLength(JSON.stringify(value), "utf8")
const textOf = (value: unknown) => `${JSON.stringify(value)}\n`
const digestPattern = /^sha256:[a-f0-9]{64}$/u

/** Preserves key order and bounds recursive traversal of external JSON. */
function mapStrings(value: Json, change: (value: string) => string, charge: (bytes: number) => void, depth = 0): Json {
  if (depth > 64) throw new Error("indexed context nesting exceeds 64 levels")
  const child = (item: Json) => mapStrings(item, change, charge, depth + 1)
  if (typeof value === "string") return change(value)
  if (Array.isArray(value)) {
    charge(2 + Math.max(0, value.length - 1))
    return value.map(child)
  }
  if (isObject(value)) {
    const entries = Object.entries(value)
    charge(2 + entries.length + Math.max(0, entries.length - 1))
    const seen = new Set<string>()
    return Object.fromEntries(entries.map(([key, item]) => {
      const next = change(key)
      if (seen.has(next)) throw new Error("duplicate indexed context key")
      seen.add(next)
      return [next, child(item)]
    }))
  }
  charge(jsonBytes(value))
  return value
}

const noCharge = () => {}
const escape = (value: string) => value.startsWith("~") ? `~${value}` : value

function countStrings(value: Json, count: (value: string) => void, depth = 0): void {
  if (depth > 64) throw new Error("indexed context nesting exceeds 64 levels")
  if (typeof value === "string") count(value)
  else if (Array.isArray(value)) for (const item of value) countStrings(item, count, depth + 1)
  else if (isObject(value)) for (const [key, item] of Object.entries(value)) {
    count(key)
    countStrings(item, count, depth + 1)
  }
}

/** Resource graph descriptions are already canonical JSON strings. Turn them
 * into objects for indexing only when their original text is reproducible. */
function indexDescription(value: string): Json {
  if (!value.startsWith("{")) return value
  try {
    const parsed = JSON.parse(value) as Json
    return isObject(parsed) && JSON.stringify(parsed) === value ? parsed : value
  } catch { return value }
}

function encodeFull(full: FullCompactContext): string {
  if (JSON.stringify(full.pathStepFields) !== JSON.stringify(pathStepFields) || JSON.stringify(full.interpretation) !== JSON.stringify(interpretation)) {
    throw new Error("indexed context expects v1 path and interpretation fields")
  }
  const body = Object.fromEntries(bodyFields.map(key => [key, key === "meanings"
    ? full.meanings.map(meaning => ({ ...meaning, description: indexDescription(meaning.description) }))
    : full[key]])) as JsonObject
  const counts = new Map<string, number>()
  countStrings(body, value => { counts.set(value, (counts.get(value) ?? 0) + 1) })
  const costs = [...counts].filter(([, count]) => count > 1).map(([value, count]) => ({ value, count, width: jsonBytes(escape(value)) }))
  costs.sort((a, b) => (b.width - 4) * (b.count - 1) - (a.width - 4) * (a.count - 1))
  const strings: string[] = [], refs = new Map<string, string>()
  for (const { value, count, width } of costs) {
    const ref = `~${strings.length}`
    if ((width - jsonBytes(ref)) * count <= jsonBytes(value) + 1) continue
    strings.push(value)
    refs.set(value, ref)
  }
  return textOf({ schema: indexedCompactContextSchema, mode: "FULL", contextDigest: full.contextDigest, strings,
    body: mapStrings(body, value => refs.get(value) ?? escape(value), noCharge) })
}

/** Recover the exact v1 FULL text. Verify the logical digest and cap expanded
 * JSON before materializing it. A host still supplies its own expected digest. */
export function expandIndexedCompactContext(text: string, maxBytes = maxContextBytes): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > maxContextBytes) throw new Error("invalid expanded context byte limit")
  if (typeof text !== "string" || Buffer.byteLength(text) > maxContextBytes) throw new Error("indexed context exceeds input byte limit")
  const packet = JSON.parse(text) as Json
  if (!isObject(packet) || !exactFields(packet, ["schema", "mode", "contextDigest", "strings", "body"])
    || packet.schema !== indexedCompactContextSchema || packet.mode !== "FULL" || typeof packet.contextDigest !== "string" || !digestPattern.test(packet.contextDigest)
    || !Array.isArray(packet.strings) || !packet.strings.every(item => typeof item === "string") || new Set(packet.strings).size !== packet.strings.length
    || !isObject(packet.body) || textOf({ schema: indexedCompactContextSchema, mode: "FULL", contextDigest: packet.contextDigest,
      strings: packet.strings, body: packet.body }) !== text) throw new Error("invalid indexed compact packet")
  const strings = packet.strings as string[]
  const widths = strings.map(jsonBytes)
  let used = 0
  const charge = (bytes: number) => {
    used += bytes
    if (used > maxBytes) throw new Error("expanded compact context exceeds byte limit")
  }
  const body = mapStrings(packet.body, value => {
    if (!value.startsWith("~") || value.startsWith("~~")) {
      const decoded = value.startsWith("~") ? value.slice(1) : value
      charge(jsonBytes(decoded))
      return decoded
    }
    const index = Number(value.slice(1))
    if (!Number.isSafeInteger(index) || index < 0 || index >= strings.length || `~${index}` !== value) throw new Error("invalid indexed context reference")
    charge(widths[index]!)
    return strings[index]!
  }, charge)
  if (!isObject(body) || !exactFields(body, bodyFields) || !Array.isArray(body.meanings)) throw new Error("invalid indexed context body")
  const meanings = body.meanings.map(value => {
    if (!isObject(value) || (typeof value.description !== "string" && !isObject(value.description))) throw new Error("invalid indexed context meaning")
    return typeof value.description === "string" ? value : { ...value, description: JSON.stringify(value.description) }
  })
  const full = { schema: "usl-agent-context-compact/v1", mode: "FULL", namespace: body.namespace, planDigest: body.planDigest, focus: body.focus,
    routes: body.routes, resources: body.resources, meanings, links: body.links, pathStepFields, paths: body.paths, target: body.target,
    coverage: body.coverage, interpretation }
  const expanded = textOf({ ...full, contextDigest: packet.contextDigest })
  if (Buffer.byteLength(expanded) > maxBytes) throw new Error("expanded compact context exceeds byte limit")
  if (digestJson(full) !== packet.contextDigest) throw new Error("indexed context digest mismatch")
  return expanded
}

/** Stateless indexed JSON delivery. The v1 logical digest and UNCHANGED
 * envelope are shared, so a receiver can reuse an exact expanded FULL. */
export function compactIndexedAgentContext(plan: SemanticPlan, query: NavigationQuery, options: IndexedCompactContextOptions = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options) || Object.keys(options).some(key => key !== "maxBytes" && key !== "knownContextDigest")) {
    return Either.left(new ContextDeliveryError({ reason: "INVALID_OPTIONS", detail: "indexed context options accept maxBytes and knownContextDigest" }))
  }
  const maxBytes = options.maxBytes === undefined ? 8192 : options.maxBytes, knownContextDigest = options.knownContextDigest
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > maxContextBytes) {
    return Either.left(new ContextDeliveryError({ reason: "INVALID_OPTIONS", detail: "invalid indexed context byte limit" }))
  }
  const logical = compactAgentContext(plan, query, { maxBytes: maxContextBytes, ...(knownContextDigest === undefined ? {} : { knownContextDigest }) })
  if (Either.isLeft(logical)) return logical
  const result = logical.right
  let text: string
  try { text = result.mode === "FULL" ? encodeFull(JSON.parse(result.text) as FullCompactContext) : result.text }
  catch (error) { return Either.left(new ContextDeliveryError({ reason: "INVALID_OPTIONS", detail: String(error) })) }
  const deliveredBytes = Buffer.byteLength(text)
  if (deliveredBytes > maxBytes) return Either.left(new ContextDeliveryError({
    reason: "BUDGET_EXCEEDED", detail: `indexed context requires ${deliveredBytes} bytes, exceeding maxBytes=${maxBytes}`, measured: deliveredBytes, limit: maxBytes,
  }))
  return Either.right({ ...result, text, stats: { ...result.stats, deliveredBytes, bytesSaved: result.stats.baselineBytes - deliveredBytes } })
}
