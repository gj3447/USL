import { renderCommandHelp, renderFamilyUsage } from "./cli-help.js"
import { parseArgs } from "node:util"
import { realpath } from "node:fs/promises"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { connectUsl, type AdapterResult } from "./adapters.js"
import { DEFAULT_USL_POLICY } from "./application.js"
import { adaptPropertyGraph } from "./integrations/property-graph.js"
import { adaptResourceGraph, resourceGraphJsonLd } from "./integrations/resource-graph.js"
import { adaptFederatedGraph } from "./integrations/federation.js"
import { writeTextAtomic } from "./storage.js"
import { readUtf8Bounded } from "./bounded-read.js"
import { PlatformUsageError } from "./cli-platform.js"
import { parseDomainProfile } from "./domain-profile.js"
import { contextFlags, parseContextOptions, nonnegativeInteger } from "./cli-context.js"
import { ContextDeliveryError, type CompactContextResult } from "./language/compact.js"
import { NavigationError } from "./language/navigation.js"

export const ADAPTER_USAGE = renderFamilyUsage("adapter")
const canonical = (file: string) => realpath(file).catch(() => resolve(file))

export const runAdapterCommand = async (argv: readonly string[]): Promise<boolean> => {
  if (argv[0] !== "adapt") return false
  if (argv.slice(1).includes("--help")) { console.log(renderCommandHelp("adapt")); return true }
  const parsed = (() => {
    try { return parseArgs({ args: argv.slice(1), allowPositionals: false, options: {
      graph: { type: "string" }, namespace: { type: "string" }, "kg-source": { type: "string" }, operation: { type: "string" }, format: { type: "string" },
      focus: { type: "string" }, target: { type: "string" }, compact: { type: "boolean" }, out: { type: "string" },
      profile: { type: "string" },
      link: { type: "string", multiple: true }, "allow-locator": { type: "string", multiple: true },
      "deny-all": { type: "boolean" }, "max-resources": { type: "string" },
      "max-hops": { type: "string" }, "max-links": { type: "string" }, "max-visits": { type: "string" }, via: { type: "string", multiple: true },
      "max-bytes": { type: "string" }, "known-context": { type: "string" }, stats: { type: "boolean" },
    } }).values } catch (failure) { throw new PlatformUsageError(String(failure)) }
  })()
  const required = (value: string | undefined, name: string) => {
    if (!value?.trim()) throw new PlatformUsageError(`--${name} is required`)
    return value
  }
  const graph = required(parsed.graph, "graph"), namespace = required(parsed.namespace, "namespace")
  const operation = parsed.operation ?? "check"
  const format = parsed.format ?? "property-graph"
  if (!["property-graph", "resource-graph", "federation"].includes(format)) throw new PlatformUsageError("--format must be property-graph, resource-graph or federation")
  if (format === "resource-graph" && parsed["kg-source"] !== undefined) throw new PlatformUsageError("resource-graph uses explicit locators, not --kg-source")
  if (format === "federation" && parsed["kg-source"] !== undefined) throw new PlatformUsageError("federation members declare any property-graph kgSource in the federation input")
  if (parsed.profile !== undefined && format !== "resource-graph") throw new PlatformUsageError("--profile requires resource-graph")
  if (!["check", "context", "observe", "jsonld"].includes(operation)) throw new PlatformUsageError("--operation must be check, context, observe or jsonld")
  if (operation === "jsonld" && format !== "resource-graph") throw new PlatformUsageError("jsonld requires --format resource-graph")
  if (operation !== "context" && contextFlags.some(flag => parsed[flag] !== undefined)) throw new PlatformUsageError("context options require context")
  if (operation !== "observe" && [parsed.link, parsed["allow-locator"], parsed["deny-all"]].some((value) => value !== undefined)) throw new PlatformUsageError("read scope flags require observe")
  if (parsed["deny-all"] && parsed["allow-locator"] !== undefined) throw new PlatformUsageError("choose --deny-all or --allow-locator")
  const maxResources = parsed["max-resources"] === undefined ? DEFAULT_USL_POLICY.maxResources : nonnegativeInteger(parsed["max-resources"], "max-resources")
  const context = operation === "context" ? parseContextOptions(parsed) : undefined
  if (context?.delivery.maxBytes !== undefined && context.delivery.maxBytes > DEFAULT_USL_POLICY.maxOutputBytes) throw new PlatformUsageError("--max-bytes exceeds server policy")
  if (parsed.out !== undefined && await canonical(parsed.out) === await canonical(graph)) throw new PlatformUsageError("--out must differ from --graph, including aliases")
  if (parsed.out !== undefined && parsed.profile !== undefined && await canonical(parsed.out) === await canonical(parsed.profile)) throw new PlatformUsageError("--out must differ from --profile, including aliases")
  const profile = parsed.profile === undefined ? undefined : parseDomainProfile(JSON.parse(await readUtf8Bounded(parsed.profile, DEFAULT_USL_POLICY.maxInputBytes)))
  const resourceOptions = { namespace, ...(profile === undefined ? {} : { profile }) }
  const usl = connectUsl({
    read: () => Effect.tryPromise(() => readUtf8Bounded(graph, DEFAULT_USL_POLICY.maxInputBytes)),
    adapt: (raw) => format === "federation" ? Either.flatMap(adaptFederatedGraph(raw), adapted => adapted.plan.namespace === namespace
      ? Either.right(adapted) : Either.left(new Error("federation namespace must match --namespace")))
      : format === "resource-graph" ? adaptResourceGraph(raw, resourceOptions)
        : adaptPropertyGraph(raw, { namespace, ...(parsed["kg-source"] === undefined ? {} : { kgSource: parsed["kg-source"] }) }),
    policy: { ...DEFAULT_USL_POLICY, maxResources, allowedLocators: parsed["allow-locator"] ?? [] },
  })
  const action = operation === "check" ? usl.check(undefined)
    : context ? usl.context(undefined, context.query, context.delivery)
    : usl.observe(undefined, { ...(parsed.link === undefined ? {} : { links: parsed.link }) })
  const result = operation === "jsonld"
    ? Either.getOrThrowWith(resourceGraphJsonLd(await readUtf8Bounded(graph, DEFAULT_USL_POLICY.maxInputBytes), resourceOptions), failure => failure)
    : Either.getOrThrowWith(await Effect.runPromise(Effect.either(action)), failure =>
      context && (failure instanceof ContextDeliveryError || failure instanceof NavigationError)
        ? new PlatformUsageError(failure.message) : failure)
  const text = JSON.stringify(result, null, 2) + "\n"
  if (Buffer.byteLength(text, "utf8") > DEFAULT_USL_POLICY.maxOutputBytes) throw new PlatformUsageError("output exceeds maxOutputBytes")
  if (context?.stats) console.error(JSON.stringify((result as AdapterResult<{ stats: CompactContextResult["stats"] }>).result.stats))
  if (parsed.out === undefined) process.stdout.write(text)
  else { await writeTextAtomic(parsed.out, text); console.log(JSON.stringify({ out: parsed.out })) }
  if (operation === "observe" && (result as { result: { status: string } }).result.status !== "RESOLVES") process.exitCode = 2
  return true
}
