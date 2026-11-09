/** P07: host-scoped GitHub REST observations. No Git transport, writes, or implicit credentials. */
import { z } from "zod"
import { contractDigest, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/u)
const text = z.string().min(1).max(512).regex(/^[^\u0000-\u001f\u007f]+$/u)
const serviceId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
const format = z.enum(["sha1", "sha256"])
const apiBase = z.string().max(2048).refine(value => {
  try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && u.href === value && u.pathname.endsWith("/") } catch { return false }
}, "expected a normalized credential-free HTTPS API base ending in /")
const headPin = z.strictObject({ serviceId, nodeId: text, nativeRepositoryId: contractIri, objectFormat: format, commit: oid })
const pullPin = z.strictObject({ number: serviceId, id: serviceId, nodeId: text, baseCommit: oid, head: headPin })
const repositoryPin = z.strictObject({ serviceId, nodeId: text, nativeRepositoryId: contractIri, objectFormat: format,
  owner: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/u),
  name: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/u).refine(s => s !== "." && s !== ".."),
  commits: z.array(oid).max(256), pulls: z.array(pullPin).max(256) })
const hostSchema = z.strictObject({ schema: z.literal("usl-native-github-host/v1"), id: contractIri, ownerNamespace: contractIri,
  scopeDigest: digest, apiBaseUrl: apiBase, apiVersion: z.enum(["2022-11-28", "2026-03-10"]), authentication: z.enum(["PUBLIC", "HOST_TOKEN"]),
  repositories: z.array(repositoryPin).min(1).max(128), maxBytes: z.number().int().min(1).max(16 * 1024 * 1024).default(1024 * 1024),
  timeoutMs: z.number().int().min(1).max(60_000).default(15_000), maxConcurrent: z.number().int().min(1).max(4).default(2) })
export type NativeGithubHostPolicy = Readonly<z.infer<typeof hostSchema>>
const selection = { schema: z.literal("usl-native-github-request/v1"), hostId: contractIri, hostPolicyDigest: digest, scopeDigest: digest, repositoryId: serviceId }
const requestSchema = z.discriminatedUnion("operation", [
  z.strictObject({ ...selection, operation: z.literal("commit"), commit: oid }),
  z.strictObject({ ...selection, operation: z.literal("pull-request"), number: serviceId }),
])
export type NativeGithubRequest = Readonly<z.infer<typeof requestSchema>>
export const parseNativeGithubRequest = (input: unknown): NativeGithubRequest => freezeContract(requestSchema.parse(contractSnapshot(input)))
const remoteRepository = z.object({ id: serviceId, node_id: text, full_name: text })
const remoteCommit = z.object({ sha: oid })
const remotePull = z.object({ id: serviceId, node_id: text, number: serviceId, state: z.enum(["open", "closed"]), draft: z.boolean().optional(),
  base: z.object({ sha: oid, repo: remoteRepository }), head: z.object({ sha: oid, repo: remoteRepository.nullable() }) })
type Repository = z.infer<typeof repositoryPin>
export interface NativeGithubGitIdentity {
  readonly nativeRepositoryId: string
  readonly serviceRepositoryId: number
  readonly serviceRepositoryNodeId: string
  readonly objectFormat: "sha1" | "sha256"
  readonly oid: string
  readonly basis: "GITHUB_API_ASSERTION_NOT_LOCAL_OBJECT_VERIFICATION"
}
export type NativeGithubFacts = Readonly<{
  repository: Readonly<{ id: number; nodeId: string; fullName: string }>
  observation: Readonly<{ kind: "commit"; git: NativeGithubGitIdentity }> | Readonly<{
    kind: "pull-request"; id: number; nodeId: string; number: number; state: "open" | "closed"; draft: boolean | null
    base: NativeGithubGitIdentity; head: NativeGithubGitIdentity
  }>
}>
const capabilities = Object.freeze({ scopedApiGet: true, gitTransport: false, writes: false, redirects: false, credentialDisclosure: false,
  localObjectVerification: "NOT_PERFORMED", authority: "NOT_GRANTED" } as const)
export interface NativeGithubReport {
  readonly schema: "usl-native-github/v1"
  readonly status: "PASS" | "HOLD"
  readonly hostId: string
  readonly ownerNamespace: string
  readonly hostPolicyDigest: string
  readonly scopeDigest: string
  readonly service: Readonly<{ kind: "GITHUB_REST"; apiBaseUrl: string; apiVersion: string }>
  readonly selection: NativeGithubRequest | null
  readonly facts: NativeGithubFacts | null
  readonly observedAt: string
  readonly requests: number
  readonly bytes: number
  readonly capabilities: typeof capabilities
  readonly consistency: "READ_ONLY_NON_ATOMIC"
  readonly reasons: readonly string[]
  /** Selected facts only, excluding timestamps, transport byte counts and unknown API fields. */
  readonly digest: string
}
export interface PreparedNativeGithub {
  readonly schema: "usl-prepared-native-github/v1"
  readonly report: NativeGithubReport
  readonly limitation: "PROCESS_LOCAL_HANDLE;READ_ONLY_NON_ATOMIC"
}
export interface NativeGithubPorts {
  /** Trusted host transport; it must honor the AbortSignal and manual redirect policy. */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Private host callback, never a serialized request field. No token is retained in a report/handle. */
  readonly getToken?: (context: Readonly<{ hostId: string; hostPolicyDigest: string; scopeDigest: string; apiBaseUrl: string; repositoryId: number }>, signal: AbortSignal) => Promise<string | undefined>
}
class Stop extends Error { constructor(readonly code: string) { super(code) } }
function stop(code: string): never { throw new Stop(code) }
const width = (value: string, format: "sha1" | "sha256") => value.length === (format === "sha1" ? 40 : 64)
export function parseNativeGithubHostPolicy(input: unknown): NativeGithubHostPolicy {
  const host = hostSchema.parse(contractSnapshot(input, 4 * 1024 * 1024)), ids = new Set<number>(), nodes = new Set<string>(), names = new Set<string>()
  const identities = new Map<number, string>(), nodeIds = new Map<string, number>()
  const bindIdentity = (pin: Pick<Repository, "serviceId" | "nodeId" | "nativeRepositoryId" | "objectFormat">) => {
    const identity = JSON.stringify([pin.nodeId, pin.nativeRepositoryId, pin.objectFormat])
    if ((identities.has(pin.serviceId) && identities.get(pin.serviceId) !== identity) || (nodeIds.has(pin.nodeId) && nodeIds.get(pin.nodeId) !== pin.serviceId)) throw new Error("conflicting GitHub service/native identity bindings")
    identities.set(pin.serviceId, identity); nodeIds.set(pin.nodeId, pin.serviceId)
  }
  for (const repo of host.repositories) {
    const name = `${repo.owner}/${repo.name}`.toLowerCase()
    if (ids.has(repo.serviceId) || nodes.has(repo.nodeId) || names.has(name)) throw new Error("duplicate GitHub repository identity or endpoint")
    ids.add(repo.serviceId); nodes.add(repo.nodeId); names.add(name)
    bindIdentity(repo)
    for (const pull of repo.pulls) bindIdentity(pull.head)
    if (new Set(repo.commits).size !== repo.commits.length || new Set(repo.pulls.map(p => p.number)).size !== repo.pulls.length ||
        new Set(repo.pulls.map(p => p.id)).size !== repo.pulls.length || new Set(repo.pulls.map(p => p.nodeId)).size !== repo.pulls.length) throw new Error("duplicate GitHub observation pin")
    if (repo.commits.some(value => !width(value, repo.objectFormat)) || repo.pulls.some(p => !width(p.baseCommit, repo.objectFormat) || !width(p.head.commit, p.head.objectFormat))) throw new Error("Git object format and OID width differ")
  }
  return freezeContract(host)
}
const parseApi = <T>(schema: z.ZodType<T>, input: unknown): T => {
  const result = schema.safeParse(input)
  if (!result.success) return stop("INVALID_API_RESPONSE")
  return result.data
}
const matchesRepository = (value: z.infer<typeof remoteRepository>, pin: Repository) =>
  value.id === pin.serviceId && value.node_id === pin.nodeId && value.full_name.toLowerCase() === `${pin.owner}/${pin.name}`.toLowerCase()
const gitIdentity = (repositoryId: string, id: number, node: string, objectFormat: "sha1" | "sha256", oid: string): NativeGithubGitIdentity =>
  ({ nativeRepositoryId: repositoryId, serviceRepositoryId: id, serviceRepositoryNodeId: node, objectFormat, oid, basis: "GITHUB_API_ASSERTION_NOT_LOCAL_OBJECT_VERIFICATION" })
const cancelBody = (response: Response) => { void response.body?.cancel().catch(() => undefined) }

/** Construction belongs to the trusted owner host. A request URL, ID or digest grants no authority. */
export function createNativeGithubAdapter(input: unknown, ports: NativeGithubPorts = {}) {
  const host = parseNativeGithubHostPolicy(input), policyDigest = contractDigest(host)
  const fetcher = ports.fetch ?? globalThis.fetch, getToken = ports.getToken
  if (typeof fetcher !== "function" || (host.authentication === "HOST_TOKEN" && typeof getToken !== "function")) throw new Error("required GitHub host port is unavailable")
  const controllers = new Set<AbortController>(), handles = new WeakMap<object, { request: NativeGithubRequest; report: NativeGithubReport }>()
  let revoked = false
  const descriptor = freezeContract({ schema: "usl-native-github-descriptor/v1" as const, hostId: host.id, ownerNamespace: host.ownerNamespace,
    scopeDigest: host.scopeDigest, hostPolicyDigest: policyDigest, capabilities })
  const report = (status: "PASS" | "HOLD", request: NativeGithubRequest | null, facts: NativeGithubFacts | null, reasons: readonly string[], requests = 0, bytes = 0): NativeGithubReport => {
    const stable = { schema: "usl-native-github/v1" as const, status, hostId: host.id, ownerNamespace: host.ownerNamespace,
      hostPolicyDigest: policyDigest, scopeDigest: host.scopeDigest, service: { kind: "GITHUB_REST" as const, apiBaseUrl: host.apiBaseUrl, apiVersion: host.apiVersion },
      selection: request, facts, capabilities, consistency: "READ_ONLY_NON_ATOMIC" as const, reasons }
    return freezeContract({ ...stable, observedAt: new Date().toISOString(), requests, bytes, digest: contractDigest(stable) })
  }
  const observe = async (input: unknown): Promise<NativeGithubReport> => {
    let request: NativeGithubRequest
    try { request = parseNativeGithubRequest(input) } catch { return report("HOLD", null, null, ["INVALID_REQUEST"]) }
    if (revoked) return report("HOLD", request, null, ["HOST_REVOKED"])
    if (request.hostId !== host.id || request.scopeDigest !== host.scopeDigest || request.hostPolicyDigest !== policyDigest) return report("HOLD", request, null, ["HOST_SCOPE_MISMATCH"])
    const repo = host.repositories.find(repo => repo.serviceId === request.repositoryId)
    if (!repo) return report("HOLD", request, null, ["REPOSITORY_NOT_ALLOWED"])
    const pullNumber = request.operation === "pull-request" ? request.number : undefined
    const pull = repo.pulls.find(p => p.number === pullNumber)
    if (request.operation === "commit" ? !repo.commits.includes(request.commit) : !pull) return report("HOLD", request, null, ["REVISION_OR_PULL_NOT_ALLOWED"])
    if (controllers.size >= host.maxConcurrent) return report("HOLD", request, null, ["HOST_BUSY"])
    const controller = new AbortController(), signal = controller.signal
    controllers.add(controller)
    let requests = 0, bytes = 0
    const check = () => { signal.throwIfAborted(); if (revoked) stop("HOST_REVOKED") }
    const abort = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason instanceof Stop ? signal.reason : new Stop("TIMEOUT")), { once: true }))
    const timeout = setTimeout(() => controller.abort(new Stop("TIMEOUT")), host.timeoutMs)
    const run = async (): Promise<NativeGithubFacts> => {
      const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": host.apiVersion, "User-Agent": "usl-native-github" }
      if (host.authentication === "HOST_TOKEN") {
        let token: string | undefined
        try { token = await getToken!(freezeContract({ hostId: host.id, hostPolicyDigest: policyDigest, scopeDigest: host.scopeDigest, apiBaseUrl: host.apiBaseUrl, repositoryId: repo.serviceId }), signal) }
        catch { check(); return stop("HOST_CREDENTIAL_UNAVAILABLE") }
        check()
        if (typeof token !== "string" || !/^[A-Za-z0-9_.=\-]{1,4096}$/u.test(token)) stop("HOST_CREDENTIAL_UNAVAILABLE")
        headers.Authorization = `Bearer ${token}`
      }
      const base = new URL(`repos/${repo.owner}/${repo.name}`, host.apiBaseUrl).href
      const get = async (url: string): Promise<unknown> => {
        check(); requests++
        const response = await fetcher(url, { method: "GET", headers: { ...headers }, signal, redirect: "manual", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" })
        if (signal.aborted || revoked) { cancelBody(response); check() }
        if (response.redirected || (response.url && response.url !== url)) { cancelBody(response); return stop("RESPONSE_URL_MISMATCH") }
        if (response.status !== 200) { cancelBody(response); return stop(response.status >= 300 && response.status < 400 ? "REDIRECT_OR_CACHE_NOT_ALLOWED" : `HTTP_${response.status}`) }
        const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase()
        if (!contentType || !/^application\/(?:json|[a-z0-9.+-]+\+json)$/u.test(contentType)) { cancelBody(response); return stop("INVALID_CONTENT_TYPE") }
        const length = response.headers.get("content-length")
        if (length !== null && (!/^\d+$/u.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > host.maxBytes - bytes)) { cancelBody(response); return stop("BODY_LIMIT") }
        if (!response.body) return stop("INVALID_API_RESPONSE")
        const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0
        const cancel = () => { void reader.cancel().catch(() => undefined) }
        signal.addEventListener("abort", cancel, { once: true })
        try {
          while (true) {
            check(); const next = await reader.read(); check(); if (next.done) break
            if (!(next.value instanceof Uint8Array)) stop("INVALID_RESPONSE_BODY")
            bytes += next.value.byteLength; size += next.value.byteLength
            if (bytes > host.maxBytes) stop("BODY_LIMIT")
            chunks.push(next.value)
          }
          const raw = new Uint8Array(size); let at = 0
          for (const chunk of chunks) { raw.set(chunk, at); at += chunk.byteLength }
          try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)) as unknown } catch { return stop("INVALID_API_RESPONSE") }
        } finally { signal.removeEventListener("abort", cancel); cancel(); reader.releaseLock() }
      }
      const before = parseApi(remoteRepository, await get(base))
      if (!matchesRepository(before, repo)) stop("REPOSITORY_IDENTITY_MISMATCH")
      let observation: NativeGithubFacts["observation"]
      if (request.operation === "commit") {
        const commit = parseApi(remoteCommit, await get(`${base}/git/commits/${request.commit}`))
        if (commit.sha !== request.commit) stop("GIT_REVISION_MISMATCH")
        observation = { kind: "commit", git: gitIdentity(repo.nativeRepositoryId, repo.serviceId, repo.nodeId, repo.objectFormat, commit.sha) }
      } else {
        const pin = pull!, actual = parseApi(remotePull, await get(`${base}/pulls/${request.number}`))
        if (actual.id !== pin.id || actual.node_id !== pin.nodeId || actual.number !== pin.number || !matchesRepository(actual.base.repo, repo)) stop("PULL_IDENTITY_MISMATCH")
        if (actual.base.sha !== pin.baseCommit || actual.head.sha !== pin.head.commit) stop("GIT_REVISION_MISMATCH")
        if (actual.head.repo === null || actual.head.repo.id !== pin.head.serviceId || actual.head.repo.node_id !== pin.head.nodeId) stop("PULL_HEAD_REPOSITORY_MISMATCH")
        observation = { kind: "pull-request", id: actual.id, nodeId: actual.node_id, number: actual.number, state: actual.state, draft: actual.draft ?? null,
          base: gitIdentity(repo.nativeRepositoryId, repo.serviceId, repo.nodeId, repo.objectFormat, actual.base.sha),
          head: gitIdentity(pin.head.nativeRepositoryId, pin.head.serviceId, pin.head.nodeId, pin.head.objectFormat, actual.head.sha) }
      }
      const after = parseApi(remoteRepository, await get(base))
      if (!matchesRepository(after, repo) || before.full_name !== after.full_name) stop("REPOSITORY_CHANGED_DURING_OBSERVATION")
      check()
      return { repository: { id: before.id, nodeId: before.node_id, fullName: before.full_name }, observation }
    }
    try { return report("PASS", request, await Promise.race([run(), abort]), [], requests, bytes) }
    catch (error) { return report("HOLD", request, null, [error instanceof Stop ? error.code : signal.aborted ? "TIMEOUT" : "TRANSPORT_OR_HOST_ERROR"], requests, bytes) }
    finally { clearTimeout(timeout); controller.abort(new Stop("OBSERVATION_FINISHED")); controllers.delete(controller) }
  }
  const prepare = async (input: unknown): Promise<PreparedNativeGithub> => {
    const request = parseNativeGithubRequest(input), observed = await observe(request)
    const result = freezeContract({ schema: "usl-prepared-native-github/v1" as const, report: observed, limitation: "PROCESS_LOCAL_HANDLE;READ_ONLY_NON_ATOMIC" as const })
    handles.set(result, { request, report: observed }); return result
  }
  const recheck = async (prepared: PreparedNativeGithub): Promise<NativeGithubReport> => {
    const stored = handles.get(prepared)
    if (!stored) throw new Error("GitHub observation was not prepared by this adapter")
    if (stored.report.status !== "PASS") return report("HOLD", stored.request, null, ["PREVIOUS_OBSERVATION_NOT_PASS"])
    const current = await observe(stored.request)
    return current.status === "PASS" && current.digest !== stored.report.digest
      ? report("HOLD", stored.request, null, ["OBSERVATION_CHANGED"], current.requests, current.bytes) : current
  }
  const revoke = () => { revoked = true; for (const controller of controllers) controller.abort(new Stop("HOST_REVOKED")) }
  return Object.freeze({ descriptor, observe, prepare, recheck, revoke })
}
