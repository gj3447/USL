/** Opt-in historical owner snapshots over real stdio MCP; no live storage operation. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, open, realpath, writeFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { contractDigest } from "../src/contract-core.js"
import { parseMcpConfig } from "../src/mcp-config.js"
import type { AgentContext } from "../src/language/navigation.js"
import type { ProgramObservation } from "../src/language/runtime.js"
import { temporary } from "./fixtures.js"

const root = fileURLToPath(new URL("..", import.meta.url))
const maxBytes = 1_048_576
const hash = (value: string | Buffer) => `sha256:${createHash("sha256").update(value).digest("hex")}`
const childEnv = { PATH: "/usr/bin:/bin", TSX_DISABLE_CACHE: "1", USL_GIT_REPOS: "{}", USL_KG_SOURCES: "{}",
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) }
interface Body<T> {
  source: { digest: string }
  identities: { resources: Record<string, string>; links: Record<string, string> }
  result: T
}
interface Relation { uid: string; from_uid: string; to_uid: string; type: string }
interface StorageResource { id: string; types: string[] }

// Keep private snapshots private even when copying them into the managed test root.
const readPrivate = async (path: string) => {
  assert.ok(await realpath(path) === resolve(path), "snapshot path must have no symlink components")
  const entry = await lstat(path)
  assert.ok(entry.isFile() && !entry.isSymbolicLink(), "snapshot must be a regular file")
  assert.equal(entry.mode & 0o777, 0o600, "snapshot must remain owner-only")
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const before = await handle.stat()
    assert.equal(before.ino, entry.ino)
    assert.equal(before.dev, entry.dev)
    assert.equal(before.mode & 0o777, 0o600)
    assert.ok(before.isFile() && before.size <= maxBytes)
    const bytes = Buffer.alloc(maxBytes + 1)
    let length = 0
    while (length < bytes.length) {
      const part = await handle.read(bytes, length, bytes.length - length, length)
      if (!part.bytesRead) break
      length += part.bytesRead
    }
    const after = await handle.stat()
    assert.ok(length <= maxBytes)
    assert.equal(length, before.size)
    assert.equal(after.size, before.size)
    assert.equal(after.mtimeMs, before.mtimeMs)
    assert.equal(after.ctimeMs, before.ctimeMs)
    return bytes.subarray(0, length)
  } finally { await handle.close() }
}

const withClient = async <T>(config: string, run: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ name: "usl-owner-storage-regression", version: "1" })
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ["--max-old-space-size=128", "--import", "tsx", "src/mcp.ts", "--config", config],
    cwd: root, env: childEnv, stderr: "pipe" })
  // Per-client deadline also closes transports on stalled startup or a tool timeout.
  const deadline = setTimeout(() => { void transport.close().catch(() => {}) }, 25_000)
  try { await client.connect(transport); return await run(client) }
  finally { clearTimeout(deadline); try { await client.close() } finally { await transport.close() } }
}
const call = async <T>(client: Client, name: string, args: Record<string, unknown>): Promise<Body<T>> => {
  const response = await client.callTool({ name, arguments: args })
  assert.equal(response.isError, undefined, `${name} must succeed (private response omitted)`)
  const content = response.content as Array<{ type: string; text?: string }>
  assert.equal(content[0]?.type, "text")
  return JSON.parse(content[0]!.text!) as Body<T>
}
const refuses = async (client: Client, name: string, args: Record<string, unknown>, message: RegExp) => {
  const response = await client.callTool({ name, arguments: args })
  assert.equal(response.isError, true)
  const content = response.content as Array<{ type: string; text?: string }>
  const errorText = content.filter(item => item.type === "text").map(item => (item.text ?? "").slice(0, 2048)).join("\n")
  assert.ok(message.test(errorText), `${name} must report the expected rejection (private response omitted)`)
}

test("registered owner storage snapshots survive relocation and reject tampering over MCP", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 90_000,
}, async t => {
  const configured = process.env.USL_OWNER_STORAGE_MCP_CONFIG
  assert.ok(configured && isAbsolute(configured), "USL_OWNER_STORAGE_MCP_CONFIG must name the private registered config")
  // This test intentionally verifies historical metadata, never freshness/admission.
  assert.equal(process.env.USL_OWNER_STORAGE_SNAPSHOT_MODE, "historical", "explicit historical mode is required; this is not a live execution test")
  const base = dirname(configured), directory = await lstat(base)
  assert.ok(directory.isDirectory() && !directory.isSymbolicLink())
  assert.equal(directory.mode & 0o777, 0o700)
  const configBytes = await readPrivate(configured)
  const config = parseMcpConfig(configBytes.toString("utf8"), base)
  assert.equal(config.policy.allowedLocators.length, 0, "snapshot read scope must remain empty")
  assert.equal(Object.keys(config.programs).length, 0, "snapshot bundle must not register programs")
  assert.deepEqual(Object.keys(config.connections ?? {}).sort(), ["hoh-storage", "omc-storage"])
  const files = new Map<string, Buffer>([[basename(configured), configBytes]])
  const graphs = new Map<string, { bytes: Buffer; data: Record<string, unknown>; digest: string }>()
  for (const owner of ["hoh", "omc"] as const) {
    const id = `${owner}-storage`, connection = config.connections![id]!
    assert.ok(dirname(connection.graph) === base, "bundle graph must be directly inside the config directory")
    assert.equal(connection.profile, undefined, "this snapshot bundle has no external profile dependency")
    const bytes = await readPrivate(connection.graph), digest = hash(bytes), data = JSON.parse(bytes.toString("utf8"))
    assert.equal(connection.expectedSourceDigest, digest, "snapshot must already have an independent startup pin")
    const manifestName = `${owner}-source.json`, manifestBytes = await readPrivate(join(base, manifestName))
    const manifest = JSON.parse(manifestBytes.toString("utf8"))
    assert.equal(manifest.graphDigest, contractDigest(data))
    // The older sidecars identify compact JSON; the startup pin identifies file bytes, including the newline.
    assert.equal(manifest.sourceAdapterDigest, hash(JSON.stringify(data)))
    assert.equal(manifest.access, "NOT_GRANTED")
    assert.ok(typeof manifest.snapshot === "string" && /OBSERVATION/.test(manifest.snapshot))
    graphs.set(id, { bytes, data, digest })
    assert.ok(!files.has(basename(connection.graph)), "bundle graph basenames must be unique")
    files.set(basename(connection.graph), bytes)
    assert.ok(!files.has(manifestName), "bundle sidecar basenames must be unique")
    files.set(manifestName, manifestBytes)
  }
  const relations = graphs.get("hoh-storage")!.data.relations as Relation[]
  const chain: Relation[] = []
  let at = "repository:hoh"
  for (const type of ["DEPLOYED_AS", "MOUNTS", "BACKED_BY", "VM_FILESYSTEM_ON_DISK", "ALLOCATED_FROM"]) {
    const selected = relations.filter(edge => edge.from_uid === at && edge.type === type)
    assert.equal(selected.length, 1, `one owner-declared ${type} edge is required`)
    chain.push(selected[0]!); at = selected[0]!.to_uid
  }
  const resources = graphs.get("omc-storage")!.data.resources as StorageResource[]
  const resourceOf = (type: string) => {
    const selected = resources.filter(item => item.types.includes(type))
    assert.equal(selected.length, 1); return selected[0]!.id
  }
  const policy = resourceOf("urn:omc:StoragePolicy"), capability = resourceOf("urn:omc:PlacementCapability")
  const dataset = process.env.USL_OWNER_STORAGE_DATASET_ID
  assert.ok(dataset, "USL_OWNER_STORAGE_DATASET_ID must explicitly select the owner dataset to test")
  assert.equal(resources.filter(item => item.id === dataset && item.types.includes("urn:omc:StorageTierDataset")).length, 1)
  const cases = [
    { connection: "hoh-storage", focus: "repository:hoh", target: at, hops: chain.length },
    { connection: "omc-storage", focus: policy, target: capability, hops: 1 },
    { connection: "omc-storage", focus: policy, target: dataset, hops: 1 },
  ]
  const contexts: Body<AgentContext>[] = []
  await t.test("actual registered connections provide exact paths and deny content reads", async () => withClient(configured, async client => {
    for (const id of graphs.keys()) {
      const checked = await call<unknown>(client, "check", { connection: id })
      assert.equal(checked.source.digest, graphs.get(id)!.digest)
      const observed = await call<ProgramObservation>(client, "observe", { connection: id })
      assert.equal(observed.result.status, "UNRESOLVED")
      assert.equal(observed.result.metrics.resolverCalls, 0)
      assert.ok(observed.result.resources.length > 0)
      assert.ok(observed.result.resources.every(resource => resource.status === "DENIED"))
      await refuses(client, "observe", { connection: id, options: { allowedLocators: [observed.result.resources[0]!.locator] } }, /expand the server read allowlist/)
    }
    for (const item of cases) {
      const body = await call<AgentContext>(client, "context", { connection: item.connection,
        query: { focus: item.focus, target: item.target, maxHops: 5, maxResources: 64, maxLinks: 128, maxVisits: 256 } })
      assert.equal(body.source.digest, graphs.get(item.connection)!.digest)
      assert.equal(body.result.target?.status, "FOUND")
      assert.equal(body.result.target.path?.steps.length, item.hops)
      assert.equal(body.result.interpretation.execution, "NOT_PLANNED")
      assert.equal(body.result.interpretation.semanticTruth, "NOT_EVALUATED")
      if (item.connection === "hoh-storage") {
        const steps = body.result.target.path!.steps
        for (const [index, edge] of chain.entries()) {
          assert.equal(steps[index]!.link, body.identities.links[edge.uid])
          assert.equal(steps[index]!.from, body.identities.resources[edge.from_uid])
          assert.equal(steps[index]!.to, body.identities.resources[edge.to_uid])
          assert.notEqual(steps[index]!.enteredRole, steps[index]!.exitedRole)
        }
      }
      contexts.push(body)
    }
    await refuses(client, "context", { connection: "omc-storage", query: { focus: "repository:hoh" } }, /not a connection resource identity/)
    await refuses(client, "check", { connection: "../hoh-storage.graph.json" }, /unknown connection/)
    await refuses(client, "observe", { connection: "hoh-storage", options: { links: ["missing-link"] } }, /not a connection link identity/)
  }))

  const relocated = await temporary(t)
  for (const [name, bytes] of files) await writeFile(join(relocated, name), bytes, { mode: 0o600, flag: "wx" })
  await t.test("moving only the bundle root preserves identities, graph pins and paths", async () => withClient(join(relocated, basename(configured)), async client => {
    for (const [index, item] of cases.entries()) {
      const body = await call<AgentContext>(client, "context", { connection: item.connection,
        query: { focus: item.focus, target: item.target, maxHops: 5, maxResources: 64, maxLinks: 128, maxVisits: 256 } })
      // Digest comparisons avoid dumping private locators into a failing TAP report.
      assert.equal(contractDigest(body.source), contractDigest(contexts[index]!.source))
      assert.equal(contractDigest(body.identities), contractDigest(contexts[index]!.identities))
      assert.equal(contractDigest(body.result), contractDigest(contexts[index]!.result))
    }
  }))
  await t.test("parseable graph replacement is refused without stale-result fallback", async () => withClient(join(relocated, basename(configured)), async client => {
    for (const id of graphs.keys()) {
      const path = join(relocated, basename(config.connections![id]!.graph)), original = graphs.get(id)!
      await call(client, "check", { connection: id })
      const mutated = JSON.parse(original.bytes.toString("utf8"))
      if (id === "hoh-storage") mutated.relations.pop()
      else mutated.links.pop()
      await writeFile(path, JSON.stringify(mutated))
      await refuses(client, "check", { connection: id }, /source digest does not match registered expectedSourceDigest/)
      await writeFile(path, original.bytes)
      assert.equal((await call(client, "check", { connection: id })).source.digest, original.digest)
      await writeFile(path, Buffer.concat([original.bytes, Buffer.from("\n")]))
      await refuses(client, "check", { connection: id }, /source digest does not match registered expectedSourceDigest/)
      await writeFile(path, original.bytes)
    }
  }))
})
