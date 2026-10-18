/** Consume committed OMC placement without turning placement into access authority. */
import { z } from "zod"
import { contractDigest, contractHash, contractSnapshot, contractText, freezeContract } from "../contract-core.js"
import { parseResourceBindings, resolveResourceRepresentation } from "../resource-bindings.js"
import { bindResourceGraph, type ResourceGraphBindingOptions } from "./resource-bindings.js"
import { resourceGraphSchema } from "./resource-graph.js"

export const OMC_PLACEMENT_SCHEMA = "omc-usl-placement-current/v1" as const
const generation = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const checkpoint = z.object({ stateGeneration: generation, stateDigest: contractHash }).strict()
const identifier = contractText.regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/)
const row = z.object({
  resource: contractText, representation: identifier, relation: z.literal("working-copy"),
  workspace: identifier, path: contractText,
  contentDigest: contractHash, contentBytes: z.number().int().min(0).max(64 * 1024 * 1024),
}).strict()
const document = z.object({
  schema: z.literal(OMC_PLACEMENT_SCHEMA), status: z.literal("CURRENT"),
  stateGeneration: generation, stateDigest: contractHash, semanticDigest: contractHash,
  registrationDigest: contractHash,
  lastOperation: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).nullable(),
  operationDigest: contractHash.nullable(), resources: z.array(row).min(1).max(64),
  provenance: z.object({
    stateSchema: z.literal("omc-placement-state/1"), graphSchema: z.literal("usl-resource-graph/v1"),
    bindingsSchema: z.literal("usl-resource-bindings/v1"), ownerImplementationDigest: contractHash,
  }).strict(),
}).strict()
const expectation = checkpoint.extend({
  exportDigest: contractHash, semanticDigest: contractHash, registrationDigest: contractHash,
  ownerImplementationDigest: contractHash, operationDigest: contractHash.nullable(),
  previous: checkpoint.optional(),
}).strict()
const selection = z.object({ resource: contractText, representation: identifier }).strict()

/** Pins must come from the caller's trusted owner transport/registration, independently of unknown input. */
export interface OmcPlacementExpectation {
  readonly stateGeneration: number
  readonly stateDigest: string
  /** Canonical full-document digest; opaque stateDigest alone cannot authenticate the exported rows. */
  readonly exportDigest: string
  readonly semanticDigest: string
  readonly registrationDigest: string
  readonly ownerImplementationDigest: string
  readonly operationDigest: string | null
  readonly previous?: { readonly stateGeneration: number; readonly stateDigest: string }
}
export interface OmcPlacementSelection { readonly resource: string; readonly representation: string }

/**
 * Pure, bounded capture. CURRENT means committed placement, not verified current
 * bytes or authorization. A trusted freshness check is required for every use;
 * a checksum copied from the unknown document does not establish authenticity.
 */
export const captureOmcPlacementCurrent = (input: unknown, expected: OmcPlacementExpectation) => {
  const current = document.parse(contractSnapshot(input))
  const pins = expectation.parse(contractSnapshot(expected))
  const exportDigest = contractDigest(current)
  if (exportDigest !== pins.exportDigest) throw new Error("OMC placement export digest mismatch")
  for (const key of ["stateGeneration", "stateDigest", "semanticDigest", "registrationDigest", "operationDigest"] as const) {
    if (current[key] !== pins[key]) throw new Error(`OMC placement ${key} mismatch`)
  }
  if (current.provenance.ownerImplementationDigest !== pins.ownerImplementationDigest) throw new Error("OMC placement owner implementation mismatch")
  if (current.stateGeneration === 0 ? current.lastOperation !== null || current.operationDigest !== null
    : current.lastOperation === null || current.operationDigest === null) throw new Error("OMC placement operation/generation mismatch")
  if (pins.previous !== undefined) {
    if (current.stateGeneration < pins.previous.stateGeneration) throw new Error("OMC placement rollback")
    if (current.stateGeneration === pins.previous.stateGeneration && current.stateDigest !== pins.previous.stateDigest) throw new Error("OMC placement generation fork")
  }
  // The existing binding parser owns path grammar, identity uniqueness and limits.
  // OMC closed-file paths do not include the workspace root itself.
  if (current.resources.some(resource => resource.path === ".")) throw new Error("OMC placement requires a file path below its workspace")
  const bindings = parseResourceBindings({ schema: "usl-resource-bindings/v1", resources: current.resources.map(resource => ({
    id: resource.resource, representations: [{ id: resource.representation, relation: resource.relation,
      kind: "workspace", workspace: resource.workspace, path: resource.path, digest: resource.contentDigest }],
  })) })
  const receipt = { schema: "usl-omc-placement-receipt/v1" as const,
    exportDigest, stateGeneration: current.stateGeneration, stateDigest: current.stateDigest,
    semanticDigest: current.semanticDigest, registrationDigest: current.registrationDigest,
    ownerImplementationDigest: current.provenance.ownerImplementationDigest,
    lastOperation: current.lastOperation, operationDigest: current.operationDigest,
    contentVerification: "NOT_PERFORMED" as const, access: "NOT_GRANTED" as const,
  }
  return freezeContract({ current, bindings, placementReceipt: { ...receipt, digest: contractDigest(receipt) } })
}

/** Resolve only the caller-selected identity through caller-registered local roots. No content read. */
export const resolveOmcPlacement = async (input: unknown, expected: OmcPlacementExpectation,
  selected: OmcPlacementSelection, options: ResourceGraphBindingOptions) => {
  const captured = captureOmcPlacementCurrent(input, expected)
  const chosen = selection.parse(contractSnapshot(selected))
  const resolved = await resolveResourceRepresentation(captured.bindings, chosen, options)
  const metadata = captured.current.resources.find(resource => resource.resource === chosen.resource && resource.representation === chosen.representation)
  if (metadata === undefined) throw new Error("OMC selected representation metadata missing")
  return freezeContract({ resolved, contentBytes: metadata.contentBytes, placementReceipt: captured.placementReceipt })
}

/** Rebind selected graph locators while retaining the existing graph's identities and meaning. */
export const bindOmcPlacementGraph = async (raw: string, input: unknown, expected: OmcPlacementExpectation,
  selected: readonly OmcPlacementSelection[], options: ResourceGraphBindingOptions) => {
  const captured = captureOmcPlacementCurrent(input, expected)
  const chosen = z.array(selection).min(1).max(64).parse(contractSnapshot(selected))
  if (typeof raw !== "string" || Buffer.byteLength(raw, "utf8") > 1024 * 1024) throw new Error("OMC owner graph must be a string of at most 1 MiB")
  const graph = resourceGraphSchema.parse(JSON.parse(raw))
  const semantic = { ...graph, resources: graph.resources.map(({ locator: _locator, ...resource }) => resource) }
  if (contractDigest(semantic) !== captured.current.semanticDigest) throw new Error("OMC owner graph semantic digest mismatch")
  const result = await bindResourceGraph(raw, captured.bindings, chosen, options)
  const receipt = { placementDigest: captured.placementReceipt.digest, bindingDigest: result.bindingReceipt.digest }
  return freezeContract({ ...result, placementReceipt: captured.placementReceipt,
    receipt: { ...receipt, digest: contractDigest(receipt) } })
}
