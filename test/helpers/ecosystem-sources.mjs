/**
 * Read-only source snapshots used by the ecosystem integration fixture.
 *
 * Roots are caller supplied: this module never discovers checkouts, reads
 * registrations, or consults environment configuration.  Each returned value
 * is a bounded JSON graph string suitable for the USL adapters.
 */
import { open, realpath } from "node:fs/promises"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { dirname, isAbsolute, resolve } from "node:path"

const ROOT = dirname(fileURLToPath(import.meta.url))
const MAX_GRAPH_BYTES = 1024 * 1024
const MAX_STDERR_BYTES = 64 * 1024
const TIMEOUT_MS = 15_000

const hohExport = `
import { backendReality } from "./src/platform/BackendRealityFile.ts";
import { realityPropertyGraph } from "./src/domain/BackendReality.ts";
const now = Number(process.argv[1]);
if (!Number.isSafeInteger(now) || now < 0) throw new Error("invalid fixed time");
process.stdout.write(JSON.stringify(realityPropertyGraph(backendReality, now)));
`

const fail = (message) => new Error(`ecosystem source: ${message}`)

const ownerRoot = async (value, label) => {
  if (typeof value !== "string" || !isAbsolute(value)) throw fail(`${label} must be an absolute caller path`)
  const path = await realpath(value)
  const info = await open(path, "r").then(async (handle) => {
    try { return await handle.stat() } finally { await handle.close() }
  })
  if (!info.isDirectory()) throw fail(`${label} is not a directory`)
  return path
}

const graphString = (value, label) => {
  if (!value || !Array.isArray(value.nodes) || !Array.isArray(value.relations)) {
    throw fail(`${label} did not return a property graph`)
  }
  const raw = JSON.stringify(value)
  if (Buffer.byteLength(raw) > MAX_GRAPH_BYTES) throw fail(`${label} graph exceeds ${MAX_GRAPH_BYTES} bytes`)
  return raw
}

const resourceGraphString = (raw, label) => {
  const value = JSON.parse(raw)
  if (value?.schema !== "usl-resource-graph/v1" || !Array.isArray(value.resources) ||
      !Array.isArray(value.meanings) || !Array.isArray(value.links)) {
    throw fail(`${label} did not return a native resource graph`)
  }
  return raw
}

const readBounded = async (path, label) => {
  const handle = await open(path, "r")
  try {
    const before = await handle.stat()
    if (!before.isFile() || before.size > MAX_GRAPH_BYTES) throw fail(`${label} is not a bounded regular file`)
    const buffer = Buffer.allocUnsafe(MAX_GRAPH_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const after = await handle.stat()
    if (!after.isFile() || after.size > MAX_GRAPH_BYTES || bytesRead > MAX_GRAPH_BYTES) {
      throw fail(`${label} exceeds ${MAX_GRAPH_BYTES} bytes`)
    }
    return buffer.subarray(0, bytesRead).toString("utf8")
  } finally {
    await handle.close()
  }
}

const run = (command, args, options) => new Promise((resolveResult, reject) => {
  const child = spawn(command, args, { ...options, shell: false, stdio: ["ignore", "pipe", "pipe"] })
  let stdout = Buffer.alloc(0)
  let stderr = Buffer.alloc(0)
  let limitError
  const append = (current, chunk, limit, label) => {
    if (limitError || current.length + chunk.length > limit) {
      limitError ??= fail(`${label} exceeds ${limit} bytes`)
      child.kill("SIGKILL")
      return current
    }
    return Buffer.concat([current, chunk])
  }
  child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk, MAX_GRAPH_BYTES, "subprocess stdout") })
  child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk, MAX_STDERR_BYTES, "subprocess stderr") })
  const timer = setTimeout(() => {
    limitError ??= fail(`subprocess exceeded ${TIMEOUT_MS}ms`)
    child.kill("SIGKILL")
  }, TIMEOUT_MS)
  child.on("error", (error) => { clearTimeout(timer); reject(error) })
  child.on("close", (code, signal) => {
    clearTimeout(timer)
    if (limitError) return reject(limitError)
    if (code !== 0) return reject(fail(`subprocess failed (${signal ?? code})`))
    resolveResult(stdout.toString("utf8"))
  })
})

const selectHoh = async (hohRoot, now) => {
  const cwd = resolve(hohRoot, "backend", "ts")
  const raw = await run(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", hohExport, String(now)], {
    cwd,
    // The export reads only tracked configuration files.  Do not pass caller
    // environment values such as credentials to the child process.
    env: {
      TSX_DISABLE_CACHE: "1",
      ...(typeof process.env.TMPDIR === "string" && process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {})
    }
  })
  return graphString(JSON.parse(raw), "HOH reality export")
}

const selectGreatFlow = async (greatFlowRoot) => {
  const script = resolve(ROOT, "ecosystem-great-flow.py")
  const raw = await run("python3", ["-B", script, resolve(greatFlowRoot)], { cwd: ROOT, env: {} })
  return graphString(JSON.parse(raw), "THE GREAT FLOW workspace projection")
}

/**
 * Collect actual owner projections without starting services or writing files.
 * `now` must be caller-fixed so fixture output is reproducible.
 */
export const collectOwnerSources = async ({ hohRoot, greatFlowRoot, omcRoot }, now) => {
  if (!Number.isSafeInteger(now) || now < 0) throw fail("now must be a non-negative integer millisecond timestamp")
  const [hohPath, greatFlowPath, omcPath] = await Promise.all([
    ownerRoot(hohRoot, "hohRoot"), ownerRoot(greatFlowRoot, "greatFlowRoot"), ownerRoot(omcRoot, "omcRoot")
  ])
  const [hoh, great_flow, omc] = await Promise.all([
    selectHoh(hohPath, now),
    selectGreatFlow(greatFlowPath),
    readBounded(resolve(omcPath, "graph", "placement.usl.json"), "OMC placement projection")
      .then((raw) => resourceGraphString(raw, "OMC placement projection"))
  ])
  return { hoh, great_flow, omc }
}
