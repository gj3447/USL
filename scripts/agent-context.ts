/** Reproducible local projections; stdout only, no agent or owner transport. */
import { readFileSync } from "node:fs"
import { z } from "zod"
import { Either } from "effect"
import { agentContextModelSchema, agentContextProfile, buildAgentContextGraph, contextPinKey, parseAgentContextModel, planAgentContextDelta } from "../src/addons/agent-context.js"
import { checkResourceGraphProfile } from "../src/domain-profile.js"
import { parseResourceGraph, resourceGraphJsonLd } from "../src/integrations/resource-graph.js"
const mode = process.argv[2] ?? "check"
if (process.argv.length > 3 || !["check", "graph", "jsonld", "plan", "schema"].includes(mode)) throw new Error("usage: agent-context.ts [check|graph|jsonld|plan|schema]")
const fixture = JSON.parse(readFileSync(new URL("../research/agent-context/fixture.json", import.meta.url), "utf8"))
const model = parseAgentContextModel(fixture.model), graph = buildAgentContextGraph(model)
const research = Either.getOrThrow(parseResourceGraph(readFileSync(new URL("../research/agent-context/research.graph.json", import.meta.url), "utf8")))
const merged = { ...graph, resources: [...graph.resources, ...research.resources], meanings: [...graph.meanings, ...research.meanings], links: [...graph.links, ...research.links] }
const message = model.messages[0]!, run = model.runs.find(r => r.id === message.receiver)!
const plan = planAgentContextDelta(model, message.id, [{ receiver: run.id, epoch: run.epoch, taskId: message.taskId, contextId: message.contextId,
  pins: [contextPinKey(model.contexts[0]!.pin)], expiresAt: 200, revoked: false }], 100)
const output = mode === "schema" ? z.toJSONSchema(agentContextModelSchema) : mode === "graph" ? merged : mode === "jsonld"
  ? Either.getOrThrow(resourceGraphJsonLd(JSON.stringify(merged), { namespace: "usl.agent.context.research", metadataMode: "descriptors" }))
  : mode === "plan" ? plan : { status: "LOCAL_STRUCTURE_CHECKED", profile: checkResourceGraphProfile(graph, agentContextProfile),
    resources: merged.resources.length, links: merged.links.length, evidenceScope: "PRIMARY_SOURCE_SUMMARIES_AND_SYNTHETIC_FIXTURE", liveTransport: "NOT_IMPLEMENTED",
    declaredPayloadBytes: { full: plan.fullPayloadBytes, send: plan.sendPayloadBytes }, authority: "NOT_GRANTED" }
console.log(JSON.stringify(output, null, 2))
