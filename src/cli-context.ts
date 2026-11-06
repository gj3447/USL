/** Shared source/adapt CLI context validation before any input read. */
import { PlatformUsageError } from "./cli-platform.js"
import { MAX_NAVIGATION_LIMITS, type NavigationQuery } from "./language/navigation.js"
import type { AdapterContextOptions } from "./adapters.js"

type Values = Readonly<Record<string, string | boolean | string[] | undefined>>
export const contextFlags = ["focus", "target", "max-hops", "max-links", "max-visits", "via", "compact", "max-bytes", "known-context", "stats"] as const
export const nonnegativeInteger = (value: string, flag: string): number => {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new PlatformUsageError(`--${flag} must be a nonnegative safe integer`)
  return Number(value)
}
export const parseContextOptions = (values: Values): { query: NavigationQuery; delivery: AdapterContextOptions; stats: boolean } => {
  if (typeof values.focus !== "string" || !values.focus.trim()) throw new PlatformUsageError("--focus is required for context")
  if (values.target !== undefined && (typeof values.target !== "string" || !values.target.trim())) throw new PlatformUsageError("--target must not be empty")
  if (!values.compact && [values["max-bytes"], values["known-context"], values.stats].some(v => v !== undefined)) throw new PlatformUsageError("--max-bytes, --known-context and --stats require --compact")
  const limits: { maxHops?: number; maxResources?: number; maxLinks?: number; maxVisits?: number } = {}
  for (const [flag, field] of [["max-hops", "maxHops"], ["max-resources", "maxResources"], ["max-links", "maxLinks"], ["max-visits", "maxVisits"]] as const) {
    const raw = values[flag]
    if (raw === undefined) continue
    if (typeof raw !== "string") throw new PlatformUsageError(`--${flag} must be a number`)
    const value = nonnegativeInteger(raw, flag)
    if (value < (field === "maxHops" ? 0 : 1) || value > MAX_NAVIGATION_LIMITS[field]) throw new PlatformUsageError(`--${flag} is outside navigation limits`)
    limits[field] = value
  }
  const rawRoutes = values.via
  if (rawRoutes !== undefined && !Array.isArray(rawRoutes)) throw new PlatformUsageError("--via must be repeated strings")
  const routes = rawRoutes?.map(value => {
    // Native relation IDs can contain colons. Only the final two fields are roles.
    const parts = value.split(":"), exit = parts.pop(), enter = parts.pop(), meaning = parts.join(":")
    if (!meaning.trim() || !enter || !exit || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(enter) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(exit) || enter === exit) throw new PlatformUsageError("--via must be MEANING_OR_RELATION_ID:ENTER:EXIT with distinct roles")
    return { meaning, enter, exit }
  })
  const bytes = values["max-bytes"], known = values["known-context"]
  if (bytes !== undefined && typeof bytes !== "string") throw new PlatformUsageError("--max-bytes must be a number")
  if (known !== undefined && (typeof known !== "string" || !/^sha256:[a-f0-9]{64}$/.test(known))) throw new PlatformUsageError("--known-context must be a SHA-256 digest")
  return { query: { focus: values.focus, ...limits, ...(typeof values.target === "string" ? { target: values.target } : {}), ...(routes === undefined ? {} : { routes }) },
    delivery: { compact: values.compact === true, ...(bytes === undefined ? {} : { maxBytes: nonnegativeInteger(bytes, "max-bytes") }), ...(known === undefined ? {} : { knownContextDigest: known }) }, stats: values.stats === true }
}
