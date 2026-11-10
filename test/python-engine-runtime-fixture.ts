/** Keep uv's temporary environment alive for the entire engine test. */
import { spawn } from "node:child_process"
import { access } from "node:fs/promises"
import { isAbsolute } from "node:path"

export async function holdPythonEngineRuntime() {
  const configured = process.env.USL_GRAPH_ENGINE_PYTHON
  if (configured) { if (!isAbsolute(configured)) throw new Error("test Python path must be absolute"); await access(configured); return { executable: configured, close: async () => {} } }
  const child = spawn("uv", ["run", "--offline", "--no-project", "--with-requirements", "scripts/requirements-standards.txt", "python3", "-B", "-u", "-c", "import sys;print(sys.executable,flush=True);sys.stdin.read()"],
    { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } })
  let errors = ""
  child.stderr.on("data", chunk => { if (errors.length < 4096) errors += String(chunk).slice(0, 4096 - errors.length) })
  const closed = new Promise<void>(resolve => child.once("close", () => resolve()))
  const close = async () => { child.stdin.end(); const timer = setTimeout(() => child.kill("SIGKILL"), 3000); try { await closed } finally { clearTimeout(timer) } }
  try {
    const executable = await new Promise<string>((resolve, reject) => {
      let text = ""
      const timer = setTimeout(() => reject(new Error("Python environment setup timed out")), 30000)
      const done = () => { clearTimeout(timer); child.stdout.removeListener("data", data); child.removeListener("error", error); child.removeListener("close", exit) }
      const error = (e: Error) => { done(); reject(e) }
      const exit = () => { done(); reject(new Error("Python environment exited: " + errors)) }
      const data = (chunk: Buffer) => {
        text += chunk.toString("utf8")
        if (text.length > 4096) { done(); reject(new Error("Python environment path output exceeded limit")) }
        else if (text.includes("\n")) { done(); resolve(text.slice(0, text.indexOf("\n")).trim()) }
      }
      child.stdout.on("data", data); child.once("error", error); child.once("close", exit)
    })
    if (!isAbsolute(executable)) throw new Error("Python environment returned a non-absolute path")
    await access(executable)
    return { executable, close }
  } catch (e) { await close(); throw e }
}
