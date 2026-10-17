/** Local, opt-in HSWM projector runner for ecosystem contract tests.
 *
 * It deliberately receives every path from its caller.  The child environment
 * contains only executable lookup state required by the selected projector;
 * registrations, credentials, and the parent environment are never forwarded.
 */
import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"

const MAX_REQUEST_BYTES = 1024 * 1024
const MAX_STDOUT_BYTES = 1024 * 1024
const MAX_STDERR_BYTES = 64 * 1024
const TIMEOUT_MS = 15_000
const EXEC_PATH = "/usr/bin:/bin"

const fail = (message) => new Error(`ecosystem HSWM: ${message}`)

const runJson = (command, args, env) => new Promise((resolveResult, reject) => {
  const child = spawn(command, args, { shell: false, env, stdio: ["ignore", "pipe", "pipe"] })
  let stdout = Buffer.alloc(0)
  let stderr = Buffer.alloc(0)
  let terminalError
  let settled = false
  const finish = (callback, value) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    callback(value)
  }
  const append = (current, chunk, limit, label) => {
    if (terminalError) return current
    if (current.length + chunk.length > limit) {
      terminalError ??= fail(`${label} exceeds ${limit} bytes`)
      child.kill("SIGKILL")
      return current
    }
    return Buffer.concat([current, chunk])
  }
  child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk, MAX_STDOUT_BYTES, "stdout") })
  child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk, MAX_STDERR_BYTES, "stderr") })
  const timer = setTimeout(() => {
    terminalError ??= fail(`projector exceeded ${TIMEOUT_MS}ms`)
    child.kill("SIGKILL")
  }, TIMEOUT_MS)
  child.once("error", error => finish(reject, error))
  child.once("close", (code, signal) => {
    if (terminalError) return finish(reject, terminalError)
    if (code !== 0) return finish(reject, fail(`projector failed (${signal ?? code})`))
    try { finish(resolveResult, JSON.parse(stdout.toString("utf8"))) }
    catch (error) { finish(reject, fail(`projector returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`)) }
  })
})

/**
 * Run one native and one Python pure projection against exactly one temporary
 * request. The request is removed before this promise settles.
 */
export const projectHswmLocally = async (hswmRoot, request) => {
  if (typeof hswmRoot !== "string" || !hswmRoot) throw fail("hswmRoot is required")
  const encoded = JSON.stringify(request)
  if (Buffer.byteLength(encoded, "utf8") > MAX_REQUEST_BYTES) throw fail(`request exceeds ${MAX_REQUEST_BYTES} bytes`)
  const workspace = await mkdtemp(join(tmpdir(), "usl-ecosystem-hswm-"))
  const requestPath = join(workspace, "request.json")
  try {
    await writeFile(requestPath, encoded, "utf8")
    const native = await runJson(join(hswmRoot, "src", "hswm", "effect-runtime", "bin", "hswm-usl"), ["project", "--request", requestPath], { PATH: EXEC_PATH })
    const python = await runJson("/usr/bin/python3", ["-B", "-m", "hswm.infrastructure.usl_cli", "project", "--request", requestPath], {
      PATH: EXEC_PATH,
      PYTHONPATH: join(hswmRoot, "src"),
    })
    return { native, python }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
