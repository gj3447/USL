/** Compare USL context traversal with a task-specific native graph query on pinned Git data. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { Either } from "effect"
import { prepareResourceContextGraph } from "../src/addons/context-preparation.js"
import { compactIndexedAgentContext, expandIndexedCompactContext } from "../src/addons/compact-context-indexed.js"
import type { ResourceGraph } from "../src/integrations/resource-graph.js"
import { compactAgentContext, type FullCompactContext } from "../src/language/compact.js"
import { formatLocator } from "../src/locator.js"

const root = fileURLToPath(new URL("../", import.meta.url))
const commit = "b4cc150df1b935bf2fa1261283d989bab98be703"
const oldCommit = "21d3f3ad8f0334644a3dea2b352138146527b315"
const directory = "research/context-remediation"
const ns = "urn:usl:context-remediation:"
const defaultLimit = 8192
const measurementLimit = 16384
const digest = (bytes: Buffer | string) => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const git = (args: string[], input?: string) => execFileSync("git", ["--no-replace-objects", ...args], {
  cwd: root, timeout: 5000, maxBuffer: 1024 * 1024, ...(input === undefined ? {} : { input }),
})
const raw = git(["show", `${commit}:${directory}/graph.json`]).toString("utf8")
const sourceDigest = digest(raw)
const profileRaw = git(["show", `${commit}:${directory}/profile.json`])
const profile: unknown = JSON.parse(profileRaw.toString("utf8"))

type Rejection = "UNKNOWN_FINDING" | "BAD_ROLES" | "STALE_GRAPH" | "PACKET_LIMIT"
type Step = { link: string; from: string; enter: string; to: string; exit: string }
type Target = { role: "artifact" | "test"; id: string; locator: string; steps: Step[] }
type TraceRequest = { input: string; expectedDigest: string; finding: string; stalePath?: string }
type Trace = { targets: Target[]; packetBytes: number; fullContextBytes?: number }
type Preparation = { status: Rejection } | { query: (finding: string, limit: number) => Trace | { status: Rejection } }
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) + "\n")

const requirements = [
  { name: "roles", code: "src/addons/context-preparation.ts", test: "test/context-preparation.test.ts", links: [13, 14, 15] },
  { name: "properties", code: "src/addons/context-preparation.ts", test: "test/context-preparation.test.ts", links: [17, 18, 19] },
  { name: "target", code: "src/language/navigation.ts", test: "test/navigation-target-priority.test.ts", links: [21, 22, 23] },
  { name: "cache", code: "src/addons/compact-context-cache.ts", test: "test/compact-context-cache.test.ts", links: [25, 26, 27] },
] as const
const paths = [...new Set(requirements.flatMap(item => [item.code, item.test]))]
const pins = new Map(git(["ls-tree", "-r", commit, "--", ...paths]).toString().trimEnd().split("\n").map(line => {
  const match = /^\d+ blob ([0-9a-f]{40})\t(.+)$/u.exec(line)
  assert.ok(match, line)
  return [match[2]!, match[1]!] as const
}))
assert.equal(pins.size, paths.length)

// Both query paths are given the same producer snapshot, role directions, and allowlisted evidence reader.
const relations = [
  { meaning: "addresses", enter: "finding", exit: "solution", fromType: "Finding", toType: "Solution" },
  { meaning: "implementedBy", enter: "solution", exit: "artifact", fromType: "Solution", toType: "Artifact" },
  { meaning: "checkedBy", enter: "solution", exit: "test", fromType: "Solution", toType: "AcceptanceCase" },
] as const

function prepareDirect(input: string, expectedSourceDigest: string): Preparation {
  if (digest(input) !== expectedSourceDigest) return { status: "STALE_GRAPH" as const }
  const graph = JSON.parse(input) as ResourceGraph
  const resources = new Map(graph.resources.map(node => [node.id, node]))
  // A direct caller can use an exact indexed query for these three native predicates.
  const edges = new Map<string, Step[]>()
  for (const relation of relations) {
    for (const link of graph.links) {
      if (link.meaning !== ns + relation.meaning) continue
      const from = link.participants.find(p => p.role === relation.enter)?.resource
      const to = link.participants.find(p => p.role === relation.exit)?.resource
      if (link.participants.length !== 2 || !from || !to
        || !resources.get(from)?.types.includes(ns + relation.fromType)
        || !resources.get(to)?.types.includes(ns + relation.toType)) return { status: "BAD_ROLES" as const }
      const key = `${relation.meaning}\0${from}`
      const bucket = edges.get(key) ?? []
      bucket.push({ link: link.id, from, enter: relation.enter, to, exit: relation.exit })
      edges.set(key, bucket)
    }
  }
  return { query: (finding, limit) => {
    if (!resources.has(finding)) return { status: "UNKNOWN_FINDING" }
    const address = edges.get(`addresses\0${finding}`) ?? []
    assert.equal(address.length, 1)
    const first = address[0]!
    const targets = relations.slice(1).map(relation => {
      const matches = edges.get(`${relation.meaning}\0${first.to}`) ?? []
      assert.equal(matches.length, 1)
      const step = matches[0]!
      return { role: relation.exit as Target["role"], id: step.to, locator: resources.get(step.to)!.locator, steps: [first, step] }
    })
    const packetBytes = bytes(targets)
    return packetBytes > limit ? { status: "PACKET_LIMIT" } : { targets, packetBytes }
  } }
}

function prepareUsl(input: string, expectedSourceDigest: string, indexed = false): Preparation {
  const result = prepareResourceContextGraph(input, { namespace: "trace.benchmark", profile, expectedSourceDigest })
  if (Either.isLeft(result)) {
    if (result.left.detail.includes("source digest does not match")) return { status: "STALE_GRAPH" as const }
    assert.match(result.left.detail, /domain profile violation/)
    return { status: "BAD_ROLES" as const }
  }
  const { plan, identities } = result.right
  const nativeResources = new Map(Object.entries(identities.resources).map(([id, name]) => [name, id]))
  const nativeLinks = new Map(Object.entries(identities.links).map(([id, name]) => [name, id]))
  const meanings = new Map(plan.meanings.map(meaning => [meaning.name, meaning.description]))
  const routes = plan.links.flatMap(link => {
    const descriptor = JSON.parse(meanings.get(link.meaning)!) as { meaning?: { id: string } }
    const route = relations.find(item => descriptor.meaning?.id === ns + item.meaning)
    return route ? [{ meaning: link.meaning, enter: route.enter, exit: route.exit }] : []
  })
  return { query: (finding, limit) => {
    const focus = identities.resources[finding]
    if (!focus) return { status: "UNKNOWN_FINDING" }
    const deliver = indexed ? compactIndexedAgentContext : compactAgentContext
    const packet = deliver(plan, { focus, routes, maxHops: 2, maxResources: 8, maxLinks: 16, maxVisits: 128 }, { maxBytes: limit })
    if (Either.isLeft(packet) && packet.left.reason === "BUDGET_EXCEEDED") return { status: "PACKET_LIMIT" }
    const delivered = Either.getOrThrowWith(packet, error => error)
    assert.equal(delivered.mode, "FULL")
    const context = JSON.parse(indexed ? expandIndexedCompactContext(delivered.text) : delivered.text) as FullCompactContext
    const resources = new Map(context.resources.map(node => [node.name, node]))
    const links = new Map(context.links.map(link => [link.name, link]))
    const targets: Target[] = context.paths.filter(path => path.steps.length === 2).map(path => {
      const steps = path.steps.map(([name, enter, exit]) => {
        const participants = links.get(name)!.participants
        const participant = (role: string) => nativeResources.get(participants.find(p => p.role === role)!.resource)!
        return { link: nativeLinks.get(name)!, from: participant(enter), enter, to: participant(exit), exit }
      })
      const last = steps.at(-1)!
      assert.ok(last.exit === "artifact" || last.exit === "test")
      return { role: last.exit, id: last.to, locator: formatLocator(resources.get(path.resource)!.locator), steps }
    })
    targets.sort((a, b) => a.role.localeCompare(b.role))
    return { targets, packetBytes: delivered.stats.deliveredBytes, fullContextBytes: delivered.stats.baselineBytes }
  } }
}

function readEvidence(targets: Target[], stalePath?: string) {
  const selected = targets.map(target => {
    const address = new URL(target.locator)
    assert.equal(address.protocol, "file:")
    assert.equal(address.hostname, "usl-repository")
    assert.equal(address.search + address.hash, "")
    return address.pathname.slice(1)
  })
  assert.ok(selected.length === 2 && selected.every(path => pins.has(path)))
  const payload = git(["cat-file", "--batch"], selected.map(path => `${path === stalePath ? oldCommit : commit}:${path}\n`).join(""))
  let offset = 0
  const citations = selected.map(path => {
    const newline = payload.indexOf(10, offset)
    assert.ok(newline >= offset)
    const header = /^([0-9a-f]{40}) blob (\d+)$/u.exec(payload.toString("ascii", offset, newline))
    assert.ok(header)
    const bytes = payload.subarray(newline + 1, newline + 1 + Number(header[2]))
    offset = newline + 1 + bytes.length
    assert.equal(payload[offset++], 10)
    const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
    assert.equal(actual, header[1])
    return { path, commit, blob: actual, bytes: bytes.length, matches: actual === pins.get(path) }
  })
  assert.equal(offset, payload.length)
  return citations
}

const prepare = { direct: prepareDirect, usl: prepareUsl,
  "usl-indexed": (input: string, expectedDigest: string) => prepareUsl(input, expectedDigest, true) }
function run(method: keyof typeof prepare, work: TraceRequest, limit = measurementLimit, prepared?: Preparation) {
  const start = performance.now()
  const empty = { snapshotInputs: 1, gitCalls: 0, gitObjects: 0, packetBytes: 0, fullContextBytes: 0 }
  const snapshot = prepared ?? prepare[method](work.input, work.expectedDigest)
  const result = "status" in snapshot ? snapshot : snapshot.query(work.finding, limit)
  if ("status" in result) return { ...empty, status: result.status, elapsedMs: performance.now() - start }
  const traceMs = performance.now() - start
  const citations = readEvidence(result.targets, work.stalePath)
  const verified = citations.every(citation => citation.matches)
  const verifiedAnswer = verified ? JSON.stringify({ targets: result.targets, citations }) + "\n" : null
  return {
    ...empty, status: verified ? "VERIFIED_PINS" as const : "STALE_BLOB" as const,
    gitCalls: 1, gitObjects: citations.length, evidenceBytes: citations.reduce((sum, citation) => sum + citation.bytes, 0),
    packetBytes: result.packetBytes, fullContextBytes: result.fullContextBytes ?? null,
    verifiedAnswerBytes: verifiedAnswer === null ? 0 : Buffer.byteLength(verifiedAnswer),
    verifiedAnswerDigest: verifiedAnswer === null ? null : digest(verifiedAnswer),
    targets: result.targets, citations: verified ? citations : [], traceMs, elapsedMs: performance.now() - start,
  }
}

const work = (name: string): TraceRequest => ({ input: raw, expectedDigest: sourceDigest, finding: ns + "finding:" + name })
const broken = JSON.parse(raw) as ResourceGraph
const bad = broken.links.find(link => link.id === ns + "link:15")!
const [first, second] = bad.participants
assert.ok(first && second)
const firstResource = first.resource
first.resource = second.resource
second.resource = firstResource
const badRaw = JSON.stringify(broken)
const adversarial = [
  { name: "unknown-finding", input: work("unknown"), expected: "UNKNOWN_FINDING", gitCalls: 0 },
  { name: "reversed-roles-with-trusted-test-pin", input: { ...work("roles"), input: badRaw, expectedDigest: digest(badRaw) }, expected: "BAD_ROLES", gitCalls: 0 },
  { name: "changed-graph-bytes", input: { ...work("roles"), input: raw + "\n" }, expected: "STALE_GRAPH", gitCalls: 0 },
  { name: "stale-git-blob", input: { ...work("target"), stalePath: "src/language/navigation.ts" }, expected: "STALE_BLOB", gitCalls: 1 },
] as const

const methods = ["direct", "usl", "usl-indexed"] as const
const results = methods.map(method => {
  const positive = requirements.map(item => {
    const answer = run(method, work(item.name))
    assert.equal(answer.status, "VERIFIED_PINS", item.name)
    assert.ok("targets" in answer)
    const solution = ns + "solution:" + item.name
    const expected = (["artifact", "test"] as const).map((role, index) => {
      const id = ns + (role === "artifact" ? `artifact:${item.code}` : `test:${item.name}`)
      return { role, id, steps: [
        { link: ns + `link:${item.links[0]}`, from: ns + "finding:" + item.name, enter: "finding", to: solution, exit: "solution" },
        { link: ns + `link:${item.links[index + 1]}`, from: solution, enter: "solution", to: id, exit: role },
      ] }
    })
    assert.deepEqual(answer.targets.map(({ locator: _locator, ...target }) => target), expected)
    assert.deepEqual(answer.citations.map(({ path, commit, blob }) => [path, commit, blob]),
      [item.code, item.test].map(path => [path, commit, pins.get(path)]))
    const { targets: _targets, citations: _citations, elapsedMs: _elapsedMs, traceMs: _traceMs, ...metrics } = answer
    const limited = run(method, work(item.name), defaultLimit)
    assert.equal(limited.status, answer.packetBytes <= defaultLimit ? "VERIFIED_PINS" : "PACKET_LIMIT")
    assert.equal(limited.gitCalls, limited.status === "VERIFIED_PINS" ? 1 : 0)
    if (method === "usl-indexed") assert.equal(limited.status, "VERIFIED_PINS", `indexed ${item.name} exceeds 8 KiB`)
    return { name: item.name, ...metrics, defaultLimitStatus: limited.status }
  })
  const negative = adversarial.map(item => {
    const answer = run(method, item.input)
    assert.equal(answer.status, item.expected, item.name)
    assert.equal(answer.gitCalls, item.gitCalls, item.name)
    if ("citations" in answer) assert.deepEqual(answer.citations, [])
    return { name: item.name, status: answer.status, snapshotInputs: answer.snapshotInputs, gitCalls: answer.gitCalls }
  })
  return { method, positive, negative }
})
for (const candidate of results.slice(1)) {
  assert.deepEqual(candidate.positive.map(item => item.verifiedAnswerDigest), results[0]!.positive.map(item => item.verifiedAnswerDigest))
}

const percentile = (values: number[], p: number) => Number(values.sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!.toFixed(3))
const summarize = (values: number[]) => ({ p50: percentile(values, 0.5), p95: percentile(values, 0.95) })
type Sample = { trace: number; total: number }
const timings = [false, true].map(reuse => {
  const prepared = reuse ? new Map(methods.map(method => [method, prepare[method](raw, sourceDigest)])) : undefined
  const samples: Record<keyof typeof prepare, Sample[]> = { direct: [], usl: [], "usl-indexed": [] }
  for (let trial = 0; trial < 10; trial++) for (const item of requirements) {
    const order = trial % 2 === 0 ? methods : [...methods].reverse()
    for (const method of order) {
      const answer = run(method, work(item.name), measurementLimit, prepared?.get(method))
      assert.ok("traceMs" in answer && answer.status === "VERIFIED_PINS")
      samples[method].push({ trace: answer.traceMs, total: answer.elapsedMs })
    }
  }
  return { reusedPreparation: reuse, methods: methods.map(method => ({ method, samples: samples[method].length,
    traceMs: summarize(samples[method].map(x => x.trace)),
    totalMs: summarize(samples[method].map(x => x.total)),
  })) }
})
console.log(JSON.stringify({ commit, oldCommit, graphDigest: sourceDigest, profileDigest: digest(profileRaw),
  node: process.version, platform: process.platform, graphInputBytes: Buffer.byteLength(raw),
  defaultLimit, measurementLimit, results, timings,
}, null, 2))
