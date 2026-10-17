import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { join } from "node:path"
import { test } from "node:test"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { fileConnectionResolver, parseMcpConfig } from "../src/mcp-config.js"
import { temporary } from "./fixtures.js"

const root = fileURLToPath(new URL("..", import.meta.url))
const childEnv = { PATH: "/usr/bin:/bin", TSX_DISABLE_CACHE: "1", USL_GIT_REPOS: "{}", USL_KG_SOURCES: "{}",
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) }
const cli = (args: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
  execFile(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { cwd: root, timeout: 15_000, maxBuffer: 64 * 1024, env: childEnv },
    (error, stdout, stderr) => resolve({ code: typeof error?.code === "number" ? error.code : error ? 1 : 0, stdout, stderr }))
})

const federation = () => JSON.stringify({ schema: "usl-federation/v1", namespace: "federation.cli", members: [
  { id: "left", format: "property-graph", source: JSON.stringify({ nodes: [{ uid: "a", properties: { locator: "https://example.test/a" } }, { uid: "b", properties: { locator: "https://example.test/b" } }], relations: [{ uid: "edge", from_uid: "a", to_uid: "b", type: "REFERENCES" }] }) },
  { id: "right", format: "resource-graph", source: JSON.stringify({ schema: "usl-resource-graph/v1", resources: [{ id: "c", types: ["urn:test:Resource"], locator: "https://example.test/c" }], meanings: [], links: [] }) },
] })

test("CLI and registered MCP file connections adapt explicit federation input without changing read policy", async t => {
  const dir = await temporary(t), graph = join(dir, "federation.json"), configFile = join(dir, "mcp.json")
  await writeFile(graph, federation(), "utf8")
  const command = await cli(["adapt", "--format", "federation", "--graph", graph, "--namespace", "federation.cli", "--operation", "check"])
  assert.equal(command.code, 0, command.stderr)
  const cliResult = JSON.parse(command.stdout)
  assert.equal(cliResult.source.adapter, "federation/v1")
  assert.equal(cliResult.result.namespace, "federation.cli")
  assert.equal((await cli(["adapt", "--format", "federation", "--graph", graph, "--namespace", "different.scope"])).code, 1)
  assert.equal((await cli(["adapt", "--format", "federation", "--graph", graph, "--namespace", "x", "--kg-source", "forbidden"])).code, 64)

  const config = parseMcpConfig(JSON.stringify({ allowedLocators: [], maxResources: 8, maxInputBytes: 65_536, maxOutputBytes: 65_536,
    programs: {}, connections: { federation: { graph: "federation.json", namespace: "federation.cli", format: "federation" } } }), dir)
  const adapted = await fileConnectionResolver(config.connections ?? {}, config.policy.maxInputBytes)("federation")
  assert.equal(adapted.source.adapter, "federation/v1")
  assert.equal(adapted.plan.namespace, "federation.cli")
  assert.deepEqual(config.policy.allowedLocators, [])
  const mismatched = parseMcpConfig(JSON.stringify({ allowedLocators: [], maxResources: 8, maxInputBytes: 65_536, maxOutputBytes: 65_536,
    programs: {}, connections: { federation: { graph: "federation.json", namespace: "different.scope", format: "federation" } } }), dir)
  await assert.rejects(fileConnectionResolver(mismatched.connections ?? {}, mismatched.policy.maxInputBytes)("federation"), /namespace must match registered connection namespace/)

  await writeFile(configFile, JSON.stringify({ allowedLocators: [], maxResources: 8, maxInputBytes: 65_536, maxOutputBytes: 65_536,
    programs: {}, connections: { federation: { graph: "federation.json", namespace: "federation.cli", format: "federation" } } }), "utf8")
  const server = fileURLToPath(new URL("../src/mcp.ts", import.meta.url))
  const tsx = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url))
  const client = new Client({ name: "usl-federation-mcp-test", version: "1" })
  const transport = new StdioClientTransport({ command: process.execPath, args: [tsx, server, "--config", configFile], cwd: root, stderr: "pipe", env: childEnv })
  let connected = false
  try {
    await client.connect(transport); connected = true
    const response = await client.callTool({ name: "check", arguments: { connection: "federation" } })
    assert.equal(response.isError, undefined)
    const body = JSON.parse((response.content[0] as { readonly text: string }).text)
    assert.equal(body.source.adapter, "federation/v1")
    assert.equal(body.result.namespace, "federation.cli")
  } finally { if (connected) await client.close(); else await transport.close() }
})
