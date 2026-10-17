/** Compose explicitly supplied owner snapshots. No discovery, reads, grants or execution. */
import { createHash } from "node:crypto"
import { Either } from "effect"
import { z } from "zod"
import type { AdaptedGraph } from "../adapters.js"
import { captureAdaptedGraph } from "../application.js"
import { freezeContract } from "../contract-core.js"
import { formatLocator } from "../locator.js"
import { compileProgram } from "../language/compiler.js"
import { composePlans } from "../language/code.js"
import { digestSource } from "../language/digest.js"
import { LanguageError, type Declaration, type SemanticPlan } from "../language/model.js"
import { adaptPropertyGraph } from "./property-graph.js"
import { adaptResourceGraph } from "./resource-graph.js"

const memberId = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/u)
const text = z.string().min(1).max(4096).regex(/\S/u)
const memberSchema = z.strictObject({ id: memberId, format: z.enum(["property-graph", "resource-graph"]),
  source: z.string().min(1), kgSource: z.string().regex(/^[A-Za-z0-9._-]+$/u).optional() })
const bridgeSchema = z.strictObject({ id: text, description: text, participants: z.array(z.strictObject({
  role: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/u), member: memberId, resource: text,
})).min(2).max(16) })
const federationSchema = z.strictObject({ schema: z.literal("usl-federation/v1"), namespace: text,
  members: z.array(memberSchema).min(1).max(8), bridges: z.array(bridgeSchema).max(128).optional(),
  selection: z.strictObject({ links: z.array(z.string().min(1).max(32768)).min(1).max(128) }).optional() })
export type FederationInput = z.input<typeof federationSchema>
const MAX_BYTES = 1024 * 1024
const unwrap = <A, E>(value: Either.Either<A, E>): A => Either.getOrThrowWith(value, error => error)
const fail = (detail: string): never => { throw new LanguageError({ phase: "compile", detail }) }
const hash = (value: string) => createHash("sha256").update(value).digest("hex")

/** Owner-qualified native identity. Moving a checkout does not change this key. */
export const federationIdentity = (member: string, nativeId: string): string =>
  JSON.stringify([memberId.parse(member), text.parse(nativeId)])
/** Bridges are caller declarations and use a namespace unavailable to owner IDs. */
export const federationBridgeIdentity = (id: string): string => JSON.stringify(["$bridge", text.parse(id)])

/** Rename internal symbols only. Preserve native direction, role, contract and locator. */
const qualify = (graph: AdaptedGraph, member: string, namespace: string): AdaptedGraph => {
  const prefix = `f_${hash(member)}_`, name = (value: string) => `${prefix}${value}`
  const plan: SemanticPlan = { ...graph.plan, namespace,
    resources: graph.plan.resources.map(resource => ({ ...resource, name: name(resource.name) })),
    meanings: graph.plan.meanings.map(meaning => ({ ...meaning, name: name(meaning.name) })),
    links: graph.plan.links.map(link => ({ ...link, name: name(link.name), meaning: name(link.meaning),
      participants: link.participants.map(participant => ({ ...participant, resource: name(participant.resource) })) })),
  }
  const identities = (mapping: Readonly<Record<string, string>>) => Object.fromEntries(
    Object.entries(mapping).map(([native, symbol]) => [federationIdentity(member, native), name(symbol)]))
  return { plan, source: graph.source, identities: { resources: identities(graph.identities.resources), links: identities(graph.identities.links) } }
}

/** Pure adapter for connectUsl/application/HSWM. Source digest binds the exact full input.
 * Two owners' equal native IDs or locators are never silently declared identical.
 * Cross-owner navigation exists only for the caller's explicit bridge declarations. */
export const adaptFederatedGraph = (raw: string): Either.Either<AdaptedGraph, LanguageError> => Either.try({
  try: () => {
    if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BYTES) return fail("federation source exceeds 1 MiB or is not text")
    const input = federationSchema.parse(JSON.parse(raw))
    if (new Set(input.members.map(member => member.id)).size !== input.members.length) return fail("duplicate federation member")
    const graphs = [...input.members].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(member => {
      if (member.format === "resource-graph" && member.kgSource !== undefined) return fail("kgSource is only valid for property-graph members")
      const options = { namespace: input.namespace, ...(member.kgSource === undefined ? {} : { kgSource: member.kgSource }) }
      const graph = unwrap(member.format === "property-graph" ? adaptPropertyGraph(member.source, options) : adaptResourceGraph(member.source, options))
      return qualify(graph, member.id, input.namespace)
    })
    const resources: Record<string, string> = Object.assign(Object.create(null), ...graphs.map(graph => graph.identities.resources))
    const links: Record<string, string> = Object.assign(Object.create(null), ...graphs.map(graph => graph.identities.links))
    const bridges = input.bridges ?? []
    if (new Set(bridges.map(bridge => bridge.id)).size !== bridges.length) return fail("duplicate federation bridge")
    const declarations: Declaration[] = []
    for (const bridge of [...bridges].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
      if (new Set(bridge.participants.map(participant => participant.role)).size !== bridge.participants.length) return fail("duplicate bridge role")
      if (new Set(bridge.participants.map(participant => participant.member)).size < 2) return fail("bridge must name at least two owners")
      const participants = [...bridge.participants].sort((a, b) => a.role < b.role ? -1 : a.role > b.role ? 1 : 0).map(participant => {
        const resource = resources[federationIdentity(participant.member, participant.resource)]
        if (resource === undefined) return fail("bridge references an unknown owner resource")
        return { role: participant.role, resource }
      })
      const name = `federation_bridge_${hash(bridge.id)}`, meaning = `${name}_meaning`
      declarations.push({ tag: "meaning", name: meaning, roles: participants.map(({ role }) => ({ name: role, kind: "any" })),
        description: JSON.stringify({ schema: "usl-federation-bridge/v1", id: bridge.id, description: bridge.description,
          authority: "CALLER_DECLARATION", semanticTruth: "NOT_EVALUATED", executionAuthority: "NOT_GRANTED" }) })
      declarations.push({ tag: "link", name, meaning, participants })
      links[federationBridgeIdentity(bridge.id)] = name
    }
    // Bridge compilation needs the selected resources in scope. Composition checks
    // repeated resource declarations rather than overwriting an owner's symbol.
    const base = unwrap(composePlans(input.namespace, graphs.map(graph => graph.plan)))
    const combined = declarations.length === 0 ? base : unwrap(compileProgram({ languageVersion: "0.1", namespace: input.namespace,
      declarations: [
        ...base.resources.map(resource => ({ tag: "resource" as const, name: resource.name, locator: formatLocator(resource.locator) })),
        ...declarations,
      ] }))
    const complete = declarations.length === 0 ? base : unwrap(composePlans(input.namespace, [base, combined]))
    // Select whole hyperedges after validating every supplied member. Never
    // silently truncate, add incident edges or infer permission from selection.
    // The selection is inside the exact raw input covered by source.digest.
    let plan = complete, selectedResources = resources, selectedLinks = links
    if (input.selection !== undefined) {
      const selected = input.selection.links
      if (new Set(selected).size !== selected.length) return fail("duplicate federation selection")
      for (const id of selected) if (!Object.hasOwn(links, id)) return fail("selection references an unknown link identity")
      const names = new Set(selected.map(id => links[id]!))
      const retainedLinks = complete.links.filter(link => names.has(link.name))
      const resourceNames = new Set(retainedLinks.flatMap(link => link.participants.map(participant => participant.resource)))
      const meaningNames = new Set(retainedLinks.map(link => link.meaning))
      plan = { ...complete, links: retainedLinks,
        resources: complete.resources.filter(resource => resourceNames.has(resource.name)),
        meanings: complete.meanings.filter(meaning => meaningNames.has(meaning.name)) }
      selectedResources = Object.fromEntries(Object.entries(resources).filter(([, name]) => resourceNames.has(name)))
      selectedLinks = Object.fromEntries(Object.entries(links).filter(([, name]) => names.has(name)))
    }
    return freezeContract(captureAdaptedGraph({ plan, identities: { resources: selectedResources, links: selectedLinks },
      source: { adapter: "federation/v1", digest: digestSource(raw) } }, 4 * MAX_BYTES))
  },
  catch: error => error instanceof LanguageError ? error : new LanguageError({ phase: "compile", detail: String(error) }),
})
