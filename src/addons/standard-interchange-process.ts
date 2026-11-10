/** Private process supervisor: contain parser worker OOM without a process core dump. */
import { Worker } from "node:worker_threads"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

const failure = (code: string, detail = code) => JSON.stringify({ status: "REJECTED", issues: [{ code, at: "/", detail: detail.slice(0, 512) }] })
try {
  let size = 0; const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    size += chunk.length; if (size > 4 * 1024 * 1024) throw new Error("INPUT_LIMIT")
    chunks.push(chunk)
  }
  const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)))
  const heap = envelope?.limits?.heapMiB
  if (!Number.isInteger(heap) || heap < 64 || heap > 256) throw new Error("INVALID_HEAP_LIMIT")
  const source = new URL(import.meta.url).pathname.endsWith(".ts"), entry = new URL(source ? "./standard-interchange-worker.ts" : "./standard-interchange-worker.js", import.meta.url)
  const code = source ? `const {tsImport}=await import(${JSON.stringify(pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api")).href)});await tsImport(${JSON.stringify(entry.href)},${JSON.stringify(import.meta.url)});` : `await import(${JSON.stringify(entry.href)});`
  // The containing process has the same explicit --max-old-space-size. Node's
  // inherited CLI override therefore cannot enlarge this worker's heap budget.
  const worker = new Worker(`(async()=>{${code}})().catch(e=>{throw e})`, { eval: true, workerData: envelope, execArgv: [],
    env: { TSX_DISABLE_CACHE: "1", NODE_DISABLE_COMPILE_CACHE: "1", NODE_NO_WARNINGS: "1" },
    resourceLimits: { maxOldGenerationSizeMb: heap, maxYoungGenerationSizeMb: 8, stackSizeMb: 1 } })
  let sent = false
  const send = (value: string) => { if (!sent) { sent = true; process.stdout.write(value) } }
  worker.on("message", (value: unknown) => { send(typeof value === "string" ? value : failure("INVALID_PROCESSOR_OUTPUT")); void worker.terminate() })
  worker.once("error", (e: Error & { code?: string }) => send(failure(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "MEMORY_LIMIT" : "PROCESSOR_FAILURE", e.message)))
  worker.once("exit", () => { if (!sent) send(failure("PROCESSOR_EXIT")) })
} catch (e) { process.stdout.write(failure("PROCESSOR_FAILURE", e instanceof Error ? e.message : "processor failure")) }
