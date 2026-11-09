/** Explicit in-process GitHub owner hosts for native profile/dispatch gates. */
import { z } from "zod"
import { contractDigest, contractIri, contractSnapshot, contractText, freezeContract } from "../contract-core.js"
import { createNativeGithubAdapter, parseNativeGithubRequest, type NativeGithubPorts, type NativeGithubRequest } from "./native-github.js"

type Adapter = ReturnType<typeof createNativeGithubAdapter>
export interface NativeGithubProfileHost {
  readonly schema: "usl-native-github-profile-host/v1"
  readonly descriptor: Adapter["descriptor"]
  readonly revoke: () => void
}
const hosts = new WeakMap<object, Adapter>()

/** Called by the trusted host, never reconstructed from profile metadata or a receipt. */
export function createNativeGithubProfileHost(policy: unknown, ports: NativeGithubPorts = {}): NativeGithubProfileHost {
  const adapter = createNativeGithubAdapter(policy, ports)
  const host = Object.freeze({ schema: "usl-native-github-profile-host/v1" as const, descriptor: adapter.descriptor, revoke: adapter.revoke })
  hosts.set(host, adapter)
  return host
}

/** Snapshot only genuine handles; copying a descriptor or container creates no authority. */
export function captureNativeGithubProfileHosts(input: readonly NativeGithubProfileHost[] = []): readonly NativeGithubProfileHost[] {
  if (!Array.isArray(input) || input.length > 128) throw new Error("invalid GitHub host registry")
  const captured = [...input], ids = new Set<string>()
  for (const host of captured) {
    const adapter = hosts.get(host)
    if (!adapter || ids.has(adapter.descriptor.hostId)) throw new Error("unregistered or duplicate GitHub profile host")
    ids.add(adapter.descriptor.hostId)
  }
  return Object.freeze(captured)
}

/** Facts-only observation: never interchangeable with a source document's raw-byte pin. */
export async function prepareNativeGithubProfileResource(registry: readonly NativeGithubProfileHost[], ownerNamespace: string,
  selection: { readonly resource: string; readonly representation: string }, request: NativeGithubRequest) {
  ownerNamespace = contractIri.parse(ownerNamespace)
  selection = freezeContract(z.strictObject({ resource: contractText, representation: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/u).max(256) }).parse(contractSnapshot(selection)))
  request = parseNativeGithubRequest(request)
  const host = captureNativeGithubProfileHosts(registry).find(h => h.descriptor.hostId === request.hostId), adapter = host && hosts.get(host)
  if (!adapter || adapter.descriptor.ownerNamespace !== ownerNamespace || adapter.descriptor.hostPolicyDigest !== request.hostPolicyDigest ||
      adapter.descriptor.scopeDigest !== request.scopeDigest) throw new Error("GitHub owner registration mismatch")
  const prepared = await adapter.prepare(request)
  const observedDigest = (digest: string) => contractDigest({ schema: "usl-native-profile-github-observation/v1", selection, ownerNamespace, reportDigest: digest })
  return Object.freeze({ report: prepared.report, digest: observedDigest(prepared.report.digest), recheck: async () => {
    const fresh = await adapter.recheck(prepared)
    return { status: fresh.status, digest: observedDigest(fresh.digest) }
  } })
}
