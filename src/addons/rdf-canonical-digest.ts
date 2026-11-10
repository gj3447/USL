/** CP11: distinct source/contract/canonical digests, with no access or entity-identity grant. */
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"
import { performance } from "node:perf_hooks"
import { runCliProcess } from "../cli-process.js"
import { contractDigest } from "../contract-core.js"
import { createStandardInterchange, interchangeByteDigest, type InterchangeIssue } from "./standard-interchange.js"
import { CANONICAL_WIRE_LIMIT, RDF_CANONICAL_PROFILE, canonicalLimitsSchema, canonicalRequestSchema,
  type CanonicalInputContract, type RdfCanonicalLimits, type RdfCanonicalValue } from "./rdf-canonical-model.js"
export { RDF_CANONICAL_PROFILE } from "./rdf-canonical-model.js"
export type { RdfCanonicalRequest, RdfCanonicalLimits, CanonicalBlankMapping, CanonicalInputContract } from "./rdf-canonical-model.js"

export type RdfCanonicalResult =
  | { readonly status: "REJECTED"; readonly issues: readonly InterchangeIssue[] }
  | { readonly status: "OK"; readonly value: RdfCanonicalValue;
      readonly rawByteDigest: { readonly algorithm: "SHA256_RAW_BYTES_V1"; readonly digest: string };
      readonly contractDigest: { readonly algorithm: "USL_CONTRACT_DIGEST_V1"; readonly digest: string; readonly contract: CanonicalInputContract };
      readonly datasetDigest: { readonly algorithm: "RDFC-1.0"; readonly messageDigestAlgorithm: "SHA256" | "SHA384"; readonly hashAlgorithm: "SHA256_CANONICAL_NQUADS_V1"; readonly digest: string };
      readonly receipt: { readonly profile: typeof RDF_CANONICAL_PROFILE; readonly inputBytes: number; readonly intermediateBytes: number;
        readonly outputBytes: number; readonly elapsedMs: number; readonly limits: RdfCanonicalLimits } }
const rejected = (code: string, detail = code): RdfCanonicalResult => ({ status: "REJECTED", issues: [{ code, at: "/", detail }] })
let active = 0

/** One deadline spans JSON-LD conversion and canonicalization. Failed reservations are retained. */
export function createRdfCanonicalizer(options: Partial<RdfCanonicalLimits> = {}) {
  const limits = canonicalLimitsSchema.parse(options), usage = { requests: 0, reservedInputBytes: 0, reservedOutputBytes: 0,
    reservedIntermediateBytes: 0, reservedDeepIterations: 0, reservedTimeMs: 0, actualIntermediateBytes: 0, actualOutputBytes: 0 }
  let running = false
  return Object.freeze({ usage: () => Object.freeze({ ...usage }),
    async canonicalize(input: unknown, signal?: AbortSignal): Promise<RdfCanonicalResult> {
      if (signal?.aborted) return rejected("ABORTED")
      if (running || active >= 2) return rejected("BUSY")
      if (usage.requests >= limits.maxRequests) return rejected("REQUEST_BUDGET")
      usage.requests++
      const start = performance.now(), remaining = () => limits.timeoutMs - Math.ceil(performance.now() - start)
      let r: ReturnType<typeof canonicalRequestSchema.parse>
      try {
        // Bound the potentially large text before Unicode validation allocates a copy.
        if (!input || typeof input !== "object" || !("text" in input) || typeof input.text !== "string") return rejected("INVALID_REQUEST")
        if (input.text.length > limits.maxInputBytes) return rejected("INPUT_LIMIT")
        if ("policy" in input && input.policy && typeof input.policy === "object" && "entries" in input.policy && Array.isArray(input.policy.entries)) {
          if (input.policy.entries.length > 16) return rejected("INPUT_LIMIT")
          for (const entry of input.policy.entries) if (entry && typeof entry === "object" &&
              ((typeof entry.document === "string" && entry.document.length > 128 * 1024) || (typeof entry.url === "string" && entry.url.length > 4 * 1024 * 1024))) return rejected("INPUT_LIMIT")
        }
        r = canonicalRequestSchema.parse(input)
      } catch { return rejected("INVALID_REQUEST") }
      const inputBytes = Buffer.byteLength(JSON.stringify(r)), rawBytes = Buffer.byteLength(r.text)
      if (rawBytes > limits.maxInputBytes || inputBytes > 4 * 1024 * 1024) return rejected("INPUT_LIMIT")
      const intermediateReservation = r.format === "application/ld+json" ? limits.maxIntermediateBytes : 0
      if (usage.reservedInputBytes + inputBytes > limits.maxTotalInputBytes || usage.reservedOutputBytes + limits.maxOutputBytes > limits.maxTotalOutputBytes ||
          usage.reservedIntermediateBytes + intermediateReservation > limits.maxTotalIntermediateBytes || usage.reservedDeepIterations + limits.maxDeepIterations > limits.maxTotalDeepIterations ||
          usage.reservedTimeMs + limits.timeoutMs > limits.maxTotalTimeMs) return rejected("LIFETIME_BUDGET")
      usage.reservedInputBytes += inputBytes; usage.reservedOutputBytes += limits.maxOutputBytes; usage.reservedIntermediateBytes += intermediateReservation
      usage.reservedDeepIterations += limits.maxDeepIterations; usage.reservedTimeMs += limits.timeoutMs
      const rawDigest = interchangeByteDigest(r.text)
      if (r.expectedSourceByteDigest && r.expectedSourceByteDigest !== rawDigest) return rejected("SOURCE_BYTES_CHANGED")
      const contract: CanonicalInputContract = { schema: "usl-rdf-canonical-input/v1", format: r.format, rawByteDigest: rawDigest, byteLength: rawBytes,
        algorithm: r.algorithm, messageDigestAlgorithm: r.messageDigestAlgorithm,
        interpretation: r.format === "application/n-quads" ? "NQUADS_PRESERVE_LANGUAGE_CASE" : r.format === "usl-rdf-dataset/v1" ? "CP10_DATASET" : "CP10_PINNED_JSONLD",
        contextPolicyDigest: r.format === "application/ld+json" ? r.policy.digest : null,
        blankNodeScope: r.format === "application/ld+json" ? r.blankNodeScope : null, baseIRI: r.format === "application/ld+json" ? r.baseIRI ?? null : null }
      running = true; active++
      let intermediateBytes = 0
      try {
        let text = r.text, format: "application/n-quads" | "usl-rdf-dataset/v1" = r.format === "application/n-quads" ? r.format : "usl-rdf-dataset/v1"
        if (remaining() < 1) return rejected("TIMEOUT")
        if (r.format === "application/ld+json") {
          const budget = remaining()
          if (budget < 1) return rejected("TIMEOUT")
          const processor = createStandardInterchange({ maxRequests: 1, maxInputBytes: limits.maxInputBytes, maxOutputBytes: limits.maxIntermediateBytes,
            maxTotalOutputBytes: limits.maxIntermediateBytes, maxQuads: limits.maxQuads, timeoutMs: budget, maxTotalTimeMs: budget, heapMiB: limits.heapMiB })
          const parsed = await processor.run({ operation: "jsonld", action: "to-rdf", text: r.text, blankNodeScope: r.blankNodeScope,
            policy: r.policy, expectedPolicyDigest: r.expectedPolicyDigest, ...(r.baseIRI ? { baseIRI: r.baseIRI } : {}) }, signal)
          usage.actualIntermediateBytes += processor.usage().actualOutputBytes
          if (parsed.status === "REJECTED") return parsed
          if (parsed.value.kind !== "dataset") return rejected("INVALID_INTERCHANGE_RESULT")
          text = JSON.stringify(parsed.value.dataset); intermediateBytes = parsed.receipt.outputBytes
          if (Buffer.byteLength(text) > limits.maxIntermediateBytes) return rejected("INTERMEDIATE_LIMIT")
        }
        if (remaining() < 1) return rejected("TIMEOUT")
        const wire = JSON.stringify({ text, format, messageDigestAlgorithm: r.messageDigestAlgorithm, limits })
        if (Buffer.byteLength(wire) > CANONICAL_WIRE_LIMIT) return rejected("INTERMEDIATE_LIMIT")
        const source = new URL(import.meta.url).pathname.endsWith(".ts"), entry = new URL(source ? "./rdf-canonical-process.ts" : "./rdf-canonical-process.js", import.meta.url)
        const args = [`--max-old-space-size=${limits.heapMiB}`, "--max-semi-space-size=8", "--stack-size=1024"]
        if (source) {
          const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api")).href
          args.push("--input-type=module", "--eval", `const {tsImport}=await import(${JSON.stringify(tsx)});await tsImport(${JSON.stringify(entry.href)},${JSON.stringify(import.meta.url)});`)
        } else args.push(fileURLToPath(entry))
        const budget = remaining(); if (budget < 1) return rejected("TIMEOUT")
        const result = await runCliProcess({ executable: process.execPath, args, cwd: fileURLToPath(new URL(".", import.meta.url)),
          env: { TSX_DISABLE_CACHE: "1", NODE_DISABLE_COMPILE_CACHE: "1", NODE_NO_WARNINGS: "1" }, input: wire,
          timeoutMs: budget, maxOutputBytes: limits.maxOutputBytes, ...(signal ? { signal } : {}) })
        usage.actualOutputBytes += result.outputBytes
        if (result.reason) return rejected(result.reason)
        const output = JSON.parse(result.stdout) as { status: string; issues: InterchangeIssue[]; value: RdfCanonicalValue }
        if (remaining() < 1) return rejected("TIMEOUT")
        if (output.status === "REJECTED") return { status: "REJECTED", issues: output.issues }
        if (output.status !== "OK" || !output.value || typeof output.value.canonicalNQuads !== "string") return rejected("INVALID_PROCESSOR_OUTPUT")
        const contractHash = contractDigest(contract), canonicalHash = interchangeByteDigest(output.value.canonicalNQuads)
        if (remaining() < 1) return rejected("TIMEOUT")
        const success: RdfCanonicalResult = { status: "OK", value: output.value, rawByteDigest: { algorithm: "SHA256_RAW_BYTES_V1", digest: rawDigest },
          contractDigest: { algorithm: "USL_CONTRACT_DIGEST_V1", digest: contractHash, contract },
          datasetDigest: { algorithm: "RDFC-1.0", messageDigestAlgorithm: r.messageDigestAlgorithm, hashAlgorithm: "SHA256_CANONICAL_NQUADS_V1", digest: canonicalHash },
          receipt: { profile: RDF_CANONICAL_PROFILE, inputBytes, intermediateBytes, outputBytes: result.outputBytes, elapsedMs: performance.now() - start, limits: { ...limits } } }
        if (Buffer.byteLength(JSON.stringify(success)) > limits.maxOutputBytes) return rejected("OUTPUT_LIMIT")
        if (remaining() < 1) return rejected("TIMEOUT")
        return success
      } catch { return rejected("PROCESSOR_FAILURE") }
      finally { running = false; active-- }
    },
  })
}
