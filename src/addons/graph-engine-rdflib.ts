/** Explicit owner-selected Python runtime; no PATH discovery, endpoint or credential collection. */
import { lstat } from "node:fs/promises"
import { isAbsolute } from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { z } from "zod"
import { contractDigest, freezeContract } from "../contract-core.js"
import { runCliProcess } from "../cli-process.js"
import { readBytesBounded } from "../bounded-read.js"
import { graphEngineDescriptor, type GraphCall, type GraphEnginePort } from "./graph-engine-adapter.js"
import type { GraphEngineData } from "./graph-engine-model.js"

export async function createRdfLibGraphEngine(input: { readonly pythonExecutable: string; readonly allowWarnings?: boolean; readonly allowInfos?: boolean }): Promise<GraphEnginePort> {
  const config = z.strictObject({ pythonExecutable: z.string().max(4096).refine(isAbsolute), allowWarnings: z.boolean().default(false), allowInfos: z.boolean().default(false) }).parse(input)
  if (process.platform !== "linux") throw new Error("RDFLib process limits require the selected Linux profile")
  const worker = fileURLToPath(new URL("./graph-engine-rdflib.py", import.meta.url))
  const hash = (b: Uint8Array) => "sha256:" + createHash("sha256").update(b).digest("hex")
  const stat = await lstat(worker)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 128 * 1024) throw new Error("invalid registered worker")
  const workerBytes = await readBytesBounded(worker, 64 * 1024)
  const implementationDigest = hash(workerBytes), workerSource = new TextDecoder("utf-8", { fatal: true }).decode(workerBytes)
  const settings = { allowWarnings: config.allowWarnings, allowInfos: config.allowInfos, normalizeLiterals: false, defaultUnion: false, sparqlDefaultGraphUnion: false,
    stringTermPolicy: "RDF11_SIMPLE_CANONICAL_DATA_ALGEBRA_AND_EXPRESSIONS", insertBlankNodes: "FRESH_PER_OPERATION",
    graphSelection: "EXPLICIT_OR_DEFAULT", externalIO: "DENY_PARSED_IO_AND_RUNTIME_AUDIT", shaclJs: false, shaclImports: false,
    cpuControl: "RLIMIT_CPU_SECONDS_PLUS_EXACT_POSTCHECK", memoryControl: "RLIMIT_AS", platform: "linux",
    runtimeBindingDigest: contractDigest({ pythonExecutable: config.pythonExecutable, implementationDigest }) }
  const descriptor = graphEngineDescriptor({ schema: "usl-graph-engine/v1", id: "urn:usl:engine:rdflib", version: "rdflib=7.6.0;pyshacl=0.40.1;owlrl=7.6.2", profile: "urn:usl:graph-engine:rdflib-inline-v1",
    model: "RDF", implementationDigest, operations: ["ASK", "SELECT", "CONSTRUCT", "DESCRIBE", "VALIDATE", "RDFS", "OWL_RL", "UPDATE"],
    settings, io: "INLINE_ONLY", resourceControl: "OWNER_ENFORCES_PROCESS_LIMITS" })
  const engineDigest = contractDigest(descriptor)
  const run = async (phase: "inspect" | "evaluate", call: GraphCall, signal: AbortSignal, data?: GraphEngineData): Promise<unknown> => {
    const error = (code: string) => ({ status: "ERROR", engineDigest, requestDigest: call.requestDigest, code, detail: code, cpuMs: 0 })
    if (signal.aborted) return error("ABORTED")
    let currentBytes: Buffer
    try { currentBytes = await readBytesBounded(worker, 64 * 1024, { signal }) }
    catch { return error(signal.aborted ? "ABORTED" : "ENGINE_SOURCE_UNAVAILABLE") }
    if (hash(currentBytes) !== implementationDigest) return error("ENGINE_SOURCE_CHANGED")
    const input = JSON.stringify({ phase, engineDigest, settings, call, ...(data ? { data } : {}) })
    if (Buffer.byteLength(input) > 8 * 1024 * 1024) return error("INPUT_LIMIT")
    const remaining = Math.floor(call.deadlineUnixMs - Date.now())
    if (remaining <= 0) return error("TIMEOUT")
    const result = await runCliProcess({ executable: config.pythonExecutable, args: ["-I", "-B", "-c", workerSource], cwd: fileURLToPath(new URL(".", import.meta.url)),
      env: { PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1", LC_ALL: "C.UTF-8" }, input, timeoutMs: Math.min(call.limits.timeoutMs, remaining), maxOutputBytes: call.limits.maxOutputBytes, signal })
    if (result.reason) return error(result.signal === "SIGXCPU" ? "CPU_LIMIT" : result.reason)
    try { return JSON.parse(result.stdout) } catch { return error("INVALID_ENGINE_OUTPUT") }
  }
  return Object.freeze({ descriptor: freezeContract(descriptor), inspect: (call: GraphCall, signal: AbortSignal) => run("inspect", call, signal),
    evaluate: (call: GraphCall, _plan: unknown, data: GraphEngineData, signal: AbortSignal) => run("evaluate", call, signal, data) })
}
