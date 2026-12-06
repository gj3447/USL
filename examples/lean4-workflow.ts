import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { hostname } from "node:os"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Effect, Either } from "effect"
import { adaptPropertyGraph, adaptResourceGraph, connectUsl, lean4ResourceGraph, leanDeclarationId, readLean4Export } from "../src/index.js"

const cwd = fileURLToPath(new URL("../lean/", import.meta.url))
const file = "Examples/Dash.lean"
const namespace = "example.lean4"
const declaration = "Demo.dash_requires_ground"
const clauseId = "spec:dash:grounded"
const groundedSentence = "The player may dash only while grounded."
const local = (relative: string) => `file://${hostname()}${fileURLToPath(new URL(relative, import.meta.url))}`
const sha256 = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`

export async function readDashSources() {
  const [projection, specification] = await Promise.all([
    readFile(new URL("./fixtures/native-graph.json", import.meta.url)),
    readFile(new URL("./fixtures/game-workflow/dash-spec.md", import.meta.url)),
  ])
  return { projection, specification }
}

// The KG concept, specification document and its one formalized clause have distinct identities.
export function dashGroundingGraph(raw: string, { projection, specification }: Awaited<ReturnType<typeof readDashSources>>) {
  const projectionText = projection.toString("utf8")
  Either.getOrThrow(adaptPropertyGraph(projectionText, { namespace }))
  const native = JSON.parse(projectionText) as {
    nodes: { uid: string; labels?: string[]; properties: { locator: string } }[]
    relations: { uid: string; type: string; from_uid: string; to_uid: string; properties: { participants?: { role: string; uid: string }[] } }[]
  }
  const concepts = native.nodes.filter(node => node.uid === "game:dash")
  const witness = native.relations.find(relation => relation.uid === "game:dash-implementation" && relation.type === "IMPLEMENTS" &&
    relation.from_uid === "repo:game" && relation.to_uid === "game:dash" &&
    relation.properties.participants?.some(p => p.role === "repository" && p.uid === relation.from_uid) &&
    relation.properties.participants.some(p => p.role === "concept" && p.uid === relation.to_uid) &&
    relation.properties.participants.some(p => p.role === "specification" && p.uid === "spec:dash"))
  if (concepts.length !== 1 || !concepts[0]!.labels?.includes("Concept") || !witness ||
      native.nodes.filter(node => node.uid === "spec:dash").length !== 1) throw new Error("dash concept/specification fixture mismatch")
  const paragraphs = specification.toString("utf8").trim().split(/\r?\n\s*\r?\n/)
  if (paragraphs[0] !== "# Dash ability" || paragraphs[1]?.split(/(?<=\.)\s+/)[0] !== groundedSentence)
    throw new Error("grounded requirement text changed")
  const specLocator = local("./fixtures/game-workflow/dash-spec.md")
  const graph = Either.getOrThrow(lean4ResourceGraph(raw, {
    namespace, source: { id: "lean:usl-example", locator: local(`../lean/${file}`) },
    bindings: [{ declaration, description: "A permitted dash implies grounded in the Boolean model.",
      resource: { id: clauseId, types: ["urn:game:RequirementClause"], locator: specLocator, metadata: { quote: groundedSentence } } }],
  }))
  const concept = concepts[0]!
  graph.resources.push(
    { id: concept.uid, types: ["urn:game:Concept"], locator: concept.properties.locator },
    { id: "fixture:dash-spec", types: ["urn:game:Specification"], locator: specLocator,
      metadata: { sourceDigest: sha256(specification) } },
    { id: "fixture:kg-projection", types: ["urn:game:Fixture"], locator: local("./fixtures/native-graph.json"),
      metadata: { sourceDigest: sha256(projection), nativeRelation: witness.uid, nativeSpecification: "spec:dash" } },
  )
  graph.meanings.push({ id: "game:requirement_clause", description: "The local specification supplies this clause for the concept in the example KG projection." })
  graph.links.push({ id: "game:dash-grounded-clause", meaning: "game:requirement_clause", participants: [
    { role: "concept", resource: concept.uid }, { role: "clause", resource: clauseId },
    { role: "specification", resource: "fixture:dash-spec" }, { role: "projection", resource: "fixture:kg-projection" },
  ] })
  graph.provenance = { sources: ["lean:usl-example", "fixture:dash-spec", "fixture:kg-projection"] }
  return graph
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sources = await readDashSources()
  const connection = connectUsl({
    read: () => readLean4Export({ cwd, file }).pipe(Effect.map(raw => JSON.stringify(dashGroundingGraph(raw, sources)))),
    adapt: raw => adaptResourceGraph(raw, { namespace, metadataMode: "descriptors" }),
  })
  const context = await Effect.runPromise(connection.context(undefined, {
    focus: "game:dash", target: leanDeclarationId("lean:usl-example", declaration),
  }, { compact: true }))
  console.log(JSON.stringify(context, null, 2))
}
