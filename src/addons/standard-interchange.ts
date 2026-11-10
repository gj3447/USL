/** Bounded, offline domain RDF / JSON-LD / LPG conversion. No owner authority is granted. */
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { runCliProcess } from "../cli-process.js"
import { contractDigest, freezeContract } from "../contract-core.js"
import { bytesDigest, contextPolicySchema, InterchangeError, limitsSchema, MAX_WIRE_BYTES, requestSchema,
  type InterchangeIssue, type InterchangeLimits, type InterchangeValue, type PinnedContextPolicy } from "./standard-interchange-model.js"
export type { InterchangeRequest, InterchangeLimits, InterchangeValue, InterchangeIssue, PinnedContextPolicy, RdfDataset, RdfQuad, RdfTerm, RdfGraph, RdfSubject } from "./standard-interchange-model.js"
export type { DomainPropertyGraph } from "./standard-interchange-lpg.js"

export const STANDARD_INTERCHANGE_PROFILE = Object.freeze({ id: "urn:usl:standard-interchange:rdf11-jsonld11-lpg:v1",
  n3: "2.13.12", jsonld: "9.0.0", rdf: "1.1", jsonLd: "1.1", lpg: "usl-domain-lpg/v1",
  emptyNamedGraphs: "REJECT_ON_SYNTAX_CONVERSION", network: "NO_LOADER_FALLBACK", authority: "NOT_GRANTED" } as const)
export const interchangeByteDigest = bytesDigest

/** The caller must pin the returned policy digest independently when submitting a request. */
export function pinInterchangeContexts(entries: PinnedContextPolicy["entries"]): PinnedContextPolicy {
  const parsed = contextPolicySchema.omit({ digest: true }).parse({ schema: "usl-pinned-contexts/v1", entries })
  if (new Set(parsed.entries.map(e => e.url)).size !== parsed.entries.length) throw new InterchangeError("DUPLICATE_CONTEXT_URL")
  for (const entry of parsed.entries) if (bytesDigest(entry.document) !== entry.byteDigest) throw new InterchangeError("CONTEXT_BYTES_CHANGED")
  parsed.entries.sort((a, b) => a.url < b.url ? -1 : 1)
  return freezeContract({ ...parsed, digest: contractDigest(parsed) })
}
export interface InterchangeReceipt {
  readonly profile: typeof STANDARD_INTERCHANGE_PROFILE
  readonly requestByteDigest: string
  readonly inputByteDigest: string
  readonly contextPolicyDigest: string | null
  readonly inputBytes: number
  readonly outputBytes: number
  readonly elapsedMs: number
  readonly node: string
  readonly heapLimitBytes: number
  readonly fidelity: "RDF_DATASET_OR_EXPLICIT_LPG_MAPPING_NOT_SOURCE_LAYOUT"
}
export type InterchangeResult =
  | { readonly status: "OK"; readonly value: InterchangeValue; readonly receipt: InterchangeReceipt }
  | { readonly status: "REJECTED"; readonly issues: readonly InterchangeIssue[] }
const rejected = (code: string, at = "/", detail = code): InterchangeResult => ({ status: "REJECTED", issues: [{ code, at, detail }] })
let activeChildren = 0

/** Lifetime reservations are never refunded on failure, timeout or cancellation; there is no retry. */
export function createStandardInterchange(options: Partial<InterchangeLimits> = {}) {
  const limits = limitsSchema.parse(options)
  const usage = { requests: 0, reservedInputBytes: 0, reservedOutputBytes: 0, reservedTimeMs: 0, actualOutputBytes: 0 }
  const scopes = new Map<string, string>()
  let running = false
  return Object.freeze({
    usage: () => Object.freeze({ ...usage }),
    async run(input: unknown, signal?: AbortSignal): Promise<InterchangeResult> {
      if (signal?.aborted) return rejected("ABORTED")
      if (running || activeChildren >= 2) return rejected("BUSY")
      if (usage.requests >= limits.maxRequests) return rejected("REQUEST_BUDGET")
      usage.requests++
      const started = performance.now()
      let request: ReturnType<typeof requestSchema.parse>, wire: string
      try {
        request = requestSchema.parse(input)
        wire = JSON.stringify({ request, limits })
        if (Buffer.byteLength(wire) > MAX_WIRE_BYTES || Buffer.byteLength(request.text) > limits.maxInputBytes) return rejected("INPUT_LIMIT")
      } catch (e) { return rejected("INVALID_REQUEST", "/", e instanceof z.ZodError ? e.issues.slice(0, 8).map(i => i.path.join("/") + ": " + i.message).join("; ") : "invalid request") }
      const inputBytes = Buffer.byteLength(wire)
      if (usage.reservedInputBytes + inputBytes > limits.maxTotalInputBytes || usage.reservedOutputBytes + limits.maxOutputBytes > limits.maxTotalOutputBytes ||
          usage.reservedTimeMs + limits.timeoutMs > limits.maxTotalTimeMs) return rejected("LIFETIME_BUDGET")
      usage.reservedInputBytes += inputBytes; usage.reservedOutputBytes += limits.maxOutputBytes; usage.reservedTimeMs += limits.timeoutMs
      running = true; activeChildren++
      try {
        const source = new URL(import.meta.url).pathname.endsWith(".ts"), worker = new URL(source ? "./standard-interchange-process.ts" : "./standard-interchange-process.js", import.meta.url)
        // Only trusted local module paths enter this bootstrap. Request data travels on stdin.
        const args = [`--max-old-space-size=${limits.heapMiB}`, "--max-semi-space-size=8", "--stack-size=1024"]
        if (source) {
          const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api")).href
          args.push("--input-type=module", "--eval", `const {tsImport}=await import(${JSON.stringify(tsx)});await tsImport(${JSON.stringify(worker.href)},${JSON.stringify(import.meta.url)});`)
        } else args.push(fileURLToPath(worker))
        const remaining = limits.timeoutMs - Math.ceil(performance.now() - started)
        if (remaining < 1) return rejected("TIMEOUT")
        const result = await runCliProcess({ executable: process.execPath, args, cwd: fileURLToPath(new URL(".", import.meta.url)),
          env: { TSX_DISABLE_CACHE: "1", NODE_DISABLE_COMPILE_CACHE: "1", NODE_NO_WARNINGS: "1" }, input: wire,
          timeoutMs: remaining, maxOutputBytes: limits.maxOutputBytes, ...(signal ? { signal } : {}) })
        usage.actualOutputBytes += result.outputBytes
        if (result.reason) return rejected(result.reason)
        if (performance.now() - started >= limits.timeoutMs) return rejected("TIMEOUT")
        const output = JSON.parse(result.stdout) as { status: string; value: InterchangeValue; issues: InterchangeIssue[]; runtime: { node: string; heapLimitBytes: number } }
        if (output.status === "REJECTED") return { status: "REJECTED", issues: output.issues }
        if (output.status !== "OK" || !output.runtime || !output.value) return rejected("INVALID_PROCESSOR_OUTPUT")
        if (output.value.kind === "dataset") {
          for (const binding of output.value.dataset.blankNodeScopes) if (scopes.has(binding.scope) && scopes.get(binding.scope) !== binding.sourceDigest) return rejected("BLANK_SCOPE_COLLISION", "/blankNodeScopes")
          for (const binding of output.value.dataset.blankNodeScopes) scopes.set(binding.scope, binding.sourceDigest)
        }
        return { status: "OK", value: output.value, receipt: { profile: STANDARD_INTERCHANGE_PROFILE,
          requestByteDigest: bytesDigest(wire), inputByteDigest: bytesDigest(request.text), contextPolicyDigest: request.operation === "jsonld" ? request.policy.digest : null,
          inputBytes, outputBytes: result.outputBytes, elapsedMs: performance.now() - started, ...output.runtime,
          fidelity: "RDF_DATASET_OR_EXPLICIT_LPG_MAPPING_NOT_SOURCE_LAYOUT" } }
      } catch { return rejected("PROCESSOR_FAILURE") }
      finally { running = false; activeChildren-- }
    },
  })
}
