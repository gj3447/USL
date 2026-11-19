/**
 * Opt-in preparation boundaries for context graphs.
 *
 * A source digest identifies the supplied graph snapshot bytes only. It does
 * not assert that a locator is fresh, reachable, authorized, or semantically
 * true.
 */
import { Either } from "effect"
import type { AdaptedGraph } from "../adapters.js"
import { parseDomainProfile, type DomainProfile } from "../domain-profile.js"
import { adaptPropertyGraph } from "../integrations/property-graph.js"
import { adaptResourceGraph } from "../integrations/resource-graph.js"
import { digestSource } from "../language/digest.js"
import { LanguageError } from "../language/model.js"

const sha256 = /^sha256:[a-f0-9]{64}$/

export interface PrepareResourceContextOptions {
  readonly namespace: string
  /** Required, closed role/type contract for the captured resource graph. */
  readonly profile: unknown
  /** SHA-256 of the exact raw graph snapshot, not of its referenced endpoints. */
  readonly expectedSourceDigest: string
}

export interface PreparePropertyContextOptions {
  readonly namespace: string
  readonly kgSource?: string
  /** SHA-256 of the exact raw graph snapshot, not of its referenced endpoints. */
  readonly expectedSourceDigest: string
}

const fail = (detail: string): never => { throw new LanguageError({ phase: "compile", detail }) }

const pinnedRaw = (raw: string, expectedSourceDigest: string): void => {
  if (typeof raw !== "string") fail("context graph raw input must be a string")
  if (typeof expectedSourceDigest !== "string" || !sha256.test(expectedSourceDigest)) fail("expectedSourceDigest must be sha256:<lowercase-hex>")
  if (digestSource(raw) !== expectedSourceDigest) fail("context graph source digest does not match expectedSourceDigest")
}

const strictProfile = (supplied: unknown): DomainProfile => {
  const profile = parseDomainProfile(supplied)
  if (!profile.closedMeanings) fail("context profile must set closedMeanings=true")
  for (const meaning of profile.meanings) {
    if (meaning.allowExtraRoles) fail(`context profile ${meaning.id} must set allowExtraRoles=false`)
    for (const role of meaning.roles) if (!role.required) fail(`context profile ${meaning.id}/${role.role} must set required=true`)
  }
  return profile
}

/**
 * Adapt a pinned resource-graph snapshot under a mandatory closed profile.
 * The result records declared structure only; it makes no semantic-truth,
 * authority, endpoint-freshness, or live-byte claim.
 */
export const prepareResourceContextGraph = (
  raw: string,
  options: PrepareResourceContextOptions,
): Either.Either<AdaptedGraph, LanguageError> => Either.try({
  try: () => {
    if (!options || typeof options !== "object" || Array.isArray(options)) fail("resource context options are required")
    const namespace = options.namespace, expectedSourceDigest = options.expectedSourceDigest, suppliedProfile = options.profile
    if (typeof namespace !== "string" || !namespace.trim() || namespace !== namespace.trim()) fail("resource context namespace is required")
    pinnedRaw(raw, expectedSourceDigest)
    const profile = strictProfile(suppliedProfile)
    const adapted = adaptResourceGraph(raw, { namespace, profile, metadataMode: "descriptors" })
    if (Either.isLeft(adapted)) throw adapted.left
    return adapted.right
  },
  catch: error => error instanceof LanguageError ? error : new LanguageError({ phase: "compile", detail: String(error) }),
})

/**
 * Adapt a pinned property-graph snapshot while retaining its supplied JSON
 * properties. This is not a reversible-mapping or semantic-equivalence claim.
 */
export const preparePropertyContextGraph = (
  raw: string,
  options: PreparePropertyContextOptions,
): Either.Either<AdaptedGraph, LanguageError> => Either.try({
  try: () => {
    if (!options || typeof options !== "object" || Array.isArray(options)) fail("property context options are required")
    const namespace = options.namespace, kgSource = options.kgSource, expectedSourceDigest = options.expectedSourceDigest
    if (typeof namespace !== "string" || !namespace.trim() || namespace !== namespace.trim()) fail("property context namespace is required")
    pinnedRaw(raw, expectedSourceDigest)
    const adapted = adaptPropertyGraph(raw, { namespace, ...(kgSource === undefined ? {} : { kgSource }), preserveProperties: true })
    if (Either.isLeft(adapted)) throw adapted.left
    return adapted.right
  },
  catch: error => error instanceof LanguageError ? error : new LanguageError({ phase: "compile", detail: String(error) }),
})
