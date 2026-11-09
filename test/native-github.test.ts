import assert from "node:assert/strict"
import { setImmediate as tick } from "node:timers/promises"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createNativeGithubAdapter, parseNativeGithubHostPolicy, type NativeGithubPorts } from "../src/addons/native-github.js"

const head = "a".repeat(40), base = "b".repeat(40), scope = `sha256:${"c".repeat(64)}`
const token = "ghp_SYNTHETIC_HOST_SECRET", cloneToken = "SYNTHETIC_RESPONSE_CLONE_SECRET"
const policy = (extra: Record<string, unknown> = {}) => ({ schema: "usl-native-github-host/v1", id: "urn:test:github-host", ownerNamespace: "urn:test:owner",
  scopeDigest: scope, apiBaseUrl: "https://api.example.invalid/", apiVersion: "2022-11-28", authentication: "PUBLIC",
  repositories: [{ serviceId: 10, nodeId: "R_base", nativeRepositoryId: "urn:native:base", objectFormat: "sha1", owner: "example", name: "repository",
    commits: [head], pulls: [{ number: 7, id: 70, nodeId: "PR_7", baseCommit: base,
      head: { serviceId: 20, nodeId: "R_fork", nativeRepositoryId: "urn:native:fork", objectFormat: "sha1", commit: head } }] }], ...extra })
const repo = () => ({ id: 10, node_id: "R_base", full_name: "example/repository", temp_clone_token: cloneToken, permissions: { admin: true } })
const pull = () => ({ id: 70, node_id: "PR_7", number: 7, state: "open", draft: false, body: "private text not returned",
  base: { sha: base, repo: repo() }, head: { sha: head, repo: { id: 20, node_id: "R_fork", full_name: "fork/repository", temp_clone_token: cloneToken } } })
const fixture = (extra: Record<string, unknown> = {}, ports: NativeGithubPorts = {}) => {
  const calls: { url: string; init: RequestInit }[] = [], actual = { repository: repo(), pull: pull(), commit: { sha: head, message: "private commit text" } }
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return Response.json(url.endsWith("/pulls/7") ? actual.pull : url.includes("/git/commits/") ? actual.commit : actual.repository)
  }
  const host = policy(extra), adapter = createNativeGithubAdapter(host, { fetch: fetcher, ...ports })
  const request = (operation: "commit" | "pull-request" = "commit") => ({ schema: "usl-native-github-request/v1", hostId: adapter.descriptor.hostId,
    hostPolicyDigest: adapter.descriptor.hostPolicyDigest, scopeDigest: scope, repositoryId: 10,
    ...(operation === "commit" ? { operation, commit: head } : { operation, number: 7 }) })
  return { adapter, host, calls, actual, request, fetcher }
}

test("P07: fixed commit observations preserve service identity, scope and separate native Git identity", async () => {
  const fx = fixture(), result = await fx.adapter.observe(fx.request())
  assert.equal(result.status, "PASS", JSON.stringify(result))
  assert.equal(result.requests, 3)
  assert.deepEqual(result.facts?.repository, { id: 10, nodeId: "R_base", fullName: "example/repository" })
  assert.equal(result.facts?.observation.kind, "commit")
  if (result.facts?.observation.kind === "commit") {
    assert.equal(result.facts.observation.git.nativeRepositoryId, "urn:native:base")
    assert.equal(result.facts.observation.git.serviceRepositoryId, 10)
    assert.equal(result.facts.observation.git.oid, head)
    assert.equal(result.facts.observation.git.basis, "GITHUB_API_ASSERTION_NOT_LOCAL_OBJECT_VERIFICATION")
  }
  const { observedAt: _, requests: __, bytes: ___, digest, ...facts } = result
  assert.equal(digest, contractDigest(facts))
  assert.ok(Number.isFinite(Date.parse(result.observedAt)))
  assert.ok(!JSON.stringify(result).includes(cloneToken))
  assert.ok(!JSON.stringify(result).includes("private commit text"))
  for (const call of fx.calls) {
    assert.equal(call.init.method, "GET"); assert.equal(call.init.redirect, "manual"); assert.equal(call.init.credentials, "omit")
    assert.equal(new Headers(call.init.headers).get("X-GitHub-Api-Version"), "2022-11-28")
    assert.equal(new Headers(call.init.headers).get("Authorization"), null)
  }
  assert.equal(result.capabilities.gitTransport, false); assert.equal(result.capabilities.writes, false)
})

test("P07: PR head/fork identity is explicit and does not authorize an API call to the fork", async () => {
  const fx = fixture(), result = await fx.adapter.observe(fx.request("pull-request"))
  assert.equal(result.status, "PASS", JSON.stringify(result))
  assert.equal(result.facts?.observation.kind, "pull-request")
  if (result.facts?.observation.kind === "pull-request") {
    assert.equal(result.facts.observation.head.nativeRepositoryId, "urn:native:fork")
    assert.equal(result.facts.observation.head.serviceRepositoryId, 20)
    assert.equal(result.facts.observation.base.serviceRepositoryId, 10)
    assert.equal(result.facts.observation.base.oid, base)
  }
  assert.ok(fx.calls.every(call => call.url.startsWith("https://api.example.invalid/repos/example/repository")))
  const before = fx.calls.length
  const denied = await fx.adapter.observe({ ...fx.request(), repositoryId: 20 })
  assert.deepEqual(denied.reasons, ["REPOSITORY_NOT_ALLOWED"]); assert.equal(fx.calls.length, before)
  assert.ok(!JSON.stringify(result).includes("private text"))
})

test("P07: request URLs, tokens, headers, foreign scopes and unapproved revisions cause zero host calls", async () => {
  let credentials = 0, requests = 0
  const fx = fixture({ authentication: "HOST_TOKEN" }, { getToken: async () => { credentials++; return token }, fetch: async () => { requests++; return Response.json(repo()) } })
  for (const change of [{ url: "https://outside.invalid/" }, { token }, { headers: { Authorization: token } },
    { hostId: "urn:other" }, { scopeDigest: `sha256:${"d".repeat(64)}` }, { hostPolicyDigest: `sha256:${"e".repeat(64)}` },
    { repositoryId: 999 }, { commit: base }]) {
    assert.equal((await fx.adapter.observe({ ...fx.request(), ...change })).status, "HOLD")
  }
  assert.equal((await fx.adapter.observe({ ...fx.request("pull-request"), number: 8 })).status, "HOLD")
  let getterReads = 0
  const accessor = { ...fx.request() }; Object.defineProperty(accessor, "commit", { enumerable: true, get: () => { getterReads++; return head } })
  assert.equal((await fx.adapter.observe(accessor)).status, "HOLD")
  assert.equal(getterReads, 0); assert.equal(requests, 0); assert.equal(credentials, 0)
})

test("P07: approved private host credentials reach only the approved endpoint and never the report/handle", async () => {
  let context: Parameters<NonNullable<NativeGithubPorts["getToken"]>>[0] | undefined
  const fx = fixture({ authentication: "HOST_TOKEN" }, { getToken: async value => { context = value; return token } })
  const prepared = await fx.adapter.prepare(fx.request())
  assert.equal(prepared.report.status, "PASS", JSON.stringify(prepared.report))
  assert.equal(context?.hostPolicyDigest, fx.adapter.descriptor.hostPolicyDigest)
  assert.equal(context?.apiBaseUrl, "https://api.example.invalid/"); assert.equal(context?.repositoryId, 10)
  assert.ok(Object.isFrozen(context))
  assert.ok(fx.calls.every(call => new Headers(call.init.headers).get("Authorization") === `Bearer ${token}`))
  assert.ok(!JSON.stringify(prepared).includes(token)); assert.ok(!JSON.stringify(prepared).includes(cloneToken))
})

test("P07: missing/malformed/throwing credentials never fall back to an unauthenticated request", async () => {
  for (const getToken of [async () => undefined, async () => "bad\nsecret", async () => { throw new Error(token) }]) {
    const fx = fixture({ authentication: "HOST_TOKEN" }, { getToken })
    const result = await fx.adapter.observe(fx.request())
    assert.deepEqual(result.reasons, ["HOST_CREDENTIAL_UNAVAILABLE"])
    assert.equal(fx.calls.length, 0); assert.ok(!JSON.stringify(result).includes(token))
  }
  const publicHost = fixture({}, { getToken: async () => { throw new Error("must not read credentials") } })
  assert.equal((await publicHost.adapter.observe(publicHost.request())).status, "PASS")
})

test("P07: repository ID/node changes at the same URL are rejected before a commit call", async () => {
  for (const change of [{ id: 999 }, { node_id: "R_other" }, { full_name: "another/repository" }]) {
    const fx = fixture(); Object.assign(fx.actual.repository, change)
    const result = await fx.adapter.observe(fx.request())
    assert.deepEqual(result.reasons, ["REPOSITORY_IDENTITY_MISMATCH"]); assert.equal(fx.calls.length, 1)
  }
})

test("P07: repository replacement during the read never yields a successful Git correspondence", async () => {
  let calls = 0
  const fx = fixture({}, { fetch: async url => { calls++; return Response.json(url.includes("/git/commits/") ? { sha: head } : calls === 3 ? { ...repo(), id: 999 } : repo()) } })
  const result = await fx.adapter.observe(fx.request())
  assert.deepEqual(result.reasons, ["REPOSITORY_CHANGED_DURING_OBSERVATION"]); assert.equal(calls, 3); assert.equal(result.facts, null)
})

test("P07: PR ID, head repository and fixed Git revisions are independently checked", async () => {
  for (const mutate of [
    (p: ReturnType<typeof pull>) => { p.id++ }, (p: ReturnType<typeof pull>) => { p.node_id = "PR_other" },
    (p: ReturnType<typeof pull>) => { p.head.repo.id++ }, (p: ReturnType<typeof pull>) => { p.head.repo.node_id = "R_other" },
    (p: ReturnType<typeof pull>) => { p.head.sha = base }, (p: ReturnType<typeof pull>) => { p.base.sha = head },
  ]) {
    const fx = fixture(); mutate(fx.actual.pull)
    const result = await fx.adapter.observe(fx.request("pull-request"))
    assert.equal(result.status, "HOLD"); assert.equal(result.facts, null); assert.equal(fx.calls.length, 2)
  }
  const fx = fixture(); (fx.actual.pull.head as { repo: unknown }).repo = null
  assert.deepEqual((await fx.adapter.observe(fx.request("pull-request"))).reasons, ["PULL_HEAD_REPOSITORY_MISMATCH"])
})

test("P07: redirects, unexpected cache responses and API errors are never followed or exposed", async () => {
  for (const status of [301, 302, 304, 403, 404, 429]) {
    let calls = 0
    const fx = fixture({ authentication: "HOST_TOKEN" }, { getToken: async () => token, fetch: async () => {
      calls++; return new Response(status === 304 ? null : token, { status, headers: { Location: "https://outside.invalid/steal" } })
    } })
    const result = await fx.adapter.observe(fx.request())
    assert.equal(result.status, "HOLD"); assert.equal(calls, 1); assert.ok(!JSON.stringify(result).includes(token))
  }
  const fx = fixture({}, { fetch: async () => { const response = Response.json(repo()); Object.defineProperty(response, "url", { value: "https://outside.invalid/" }); return response } })
  assert.deepEqual((await fx.adapter.observe(fx.request())).reasons, ["RESPONSE_URL_MISMATCH"])
})

test("P07: invalid UTF-8, JSON, schema and content types fail closed", async () => {
  for (const response of [
    () => new Response(new Uint8Array([0xc3, 0x28]), { headers: { "Content-Type": "application/json" } }),
    () => new Response("{bad", { headers: { "Content-Type": "application/json" } }),
    () => Response.json({ ...repo(), id: "10" }), () => new Response("<html>secret</html>", { headers: { "Content-Type": "text/html" } }),
    () => new Response(new ReadableStream({ start(controller) { controller.enqueue("not byte chunks"); controller.close() } }), { headers: { "Content-Type": "application/json" } }),
  ]) {
    const fx = fixture({}, { fetch: async () => response() })
    assert.equal((await fx.adapter.observe(fx.request())).status, "HOLD")
  }
})

test("P07: the body budget is shared across all three responses", async () => {
  const size = Buffer.byteLength(JSON.stringify(repo())) * 2 + Buffer.byteLength(JSON.stringify({ sha: head, message: "private commit text" }))
  const fx = fixture({ maxBytes: size - 1 }), result = await fx.adapter.observe(fx.request())
  assert.deepEqual(result.reasons, ["BODY_LIMIT"]); assert.equal(fx.calls.length, 3)
})

test("P07: early body-limit refusal cancels an endless producer without waiting on its cancel promise", async () => {
  let cancelled = 0
  const fx = fixture({ maxBytes: 8, timeoutMs: 200 }, { fetch: async () => new Response(new ReadableStream({ cancel: () => { cancelled++; return new Promise(() => {}) } }),
    { headers: { "Content-Type": "application/json", "Content-Length": "999" } }) })
  assert.deepEqual((await fx.adapter.observe(fx.request())).reasons, ["BODY_LIMIT"]); assert.equal(cancelled, 1)
})

test("P07: one deadline covers credential acquisition and prevents late credentials from starting GETs", async () => {
  let release: ((value: string) => void) | undefined
  const fx = fixture({ authentication: "HOST_TOKEN", timeoutMs: 20 }, { getToken: async () => new Promise(resolve => { release = resolve }) })
  const result = await fx.adapter.observe(fx.request())
  assert.deepEqual(result.reasons, ["TIMEOUT"]); assert.equal(fx.calls.length, 0)
  release!(token); await tick(); assert.equal(fx.calls.length, 0)
})

test("P07: stalled fetch and stalled response body are bounded and aborted", async () => {
  let signal: AbortSignal | null | undefined, cancelled = 0
  const waiting = fixture({ timeoutMs: 20 }, { fetch: async (_, init) => { signal = init.signal; return new Promise(() => {}) } })
  assert.deepEqual((await waiting.adapter.observe(waiting.request())).reasons, ["TIMEOUT"]); assert.equal(signal?.aborted, true)
  const streaming = fixture({ timeoutMs: 20 }, { fetch: async () => new Response(new ReadableStream({ cancel: () => { cancelled++ } }), { headers: { "Content-Type": "application/json" } }) })
  assert.deepEqual((await streaming.adapter.observe(streaming.request())).reasons, ["TIMEOUT"]); await tick(); assert.equal(cancelled, 1)
})

test("P07: host revocation cancels in-flight observations and prohibits later requests", async () => {
  let release: ((response: Response) => void) | undefined, calls = 0, cancelled = 0
  const fx = fixture({}, { fetch: async () => { calls++; return new Promise(resolve => { release = resolve }) } })
  const pending = fx.adapter.observe(fx.request()); await tick(); fx.adapter.revoke()
  assert.deepEqual((await pending).reasons, ["HOST_REVOKED"])
  release!(new Response(new ReadableStream({ cancel: () => { cancelled++ } })))
  await tick(); assert.equal(cancelled, 1); assert.equal(calls, 1)
  assert.deepEqual((await fx.adapter.observe(fx.request())).reasons, ["HOST_REVOKED"]); assert.equal(calls, 1)
})

test("P07: concurrent requests cannot exceed the host slot limit", async () => {
  let calls = 0
  const fx = fixture({ maxConcurrent: 1 }, { fetch: async () => { calls++; return new Promise(() => {}) } })
  const pending = fx.adapter.observe(fx.request()); await tick()
  assert.deepEqual((await fx.adapter.observe(fx.request())).reasons, ["HOST_BUSY"]); assert.equal(calls, 1)
  fx.adapter.revoke(); assert.equal((await pending).status, "HOLD")
})

test("P07: prepared observations are adapter-local and rechecks track selected facts only", async () => {
  const fx = fixture(), handle = await fx.adapter.prepare(fx.request("pull-request"))
  assert.equal(handle.report.status, "PASS")
  await assert.rejects(fx.adapter.recheck(structuredClone(handle)), /not prepared/u)
  const other = fixture(); await assert.rejects(other.adapter.recheck(handle), /not prepared/u); assert.equal(other.calls.length, 0)
  fx.actual.repository.temp_clone_token = "CHANGED_UNKNOWN_FIELD"
  assert.equal((await fx.adapter.recheck(handle)).status, "PASS")
  fx.actual.pull.state = "closed"
  assert.deepEqual((await fx.adapter.recheck(handle)).reasons, ["OBSERVATION_CHANGED"])
})

test("P07: host policy snapshots cannot be widened by mutating the original object", async () => {
  const fx = fixture(); fx.host.repositories[0]!.serviceId = 999
  assert.equal((await fx.adapter.observe(fx.request())).status, "PASS")
  assert.deepEqual((await fx.adapter.observe({ ...fx.request(), repositoryId: 999 })).reasons, ["REPOSITORY_NOT_ALLOWED"])
  for (const extra of [{ apiBaseUrl: "http://api.example.invalid/" }, { apiBaseUrl: "https://secret@api.example.invalid/" },
    { apiBaseUrl: "https://api.example.invalid/?token=x" }, { repositories: [policy().repositories[0], policy().repositories[0]] }]) {
    assert.throws(() => parseNativeGithubHostPolicy(policy(extra)))
  }
  assert.throws(() => createNativeGithubAdapter(policy({ authentication: "HOST_TOKEN" })), /host port/u)
  const conflict = policy(); conflict.repositories[0]!.pulls[0]!.head.serviceId = 10
  assert.throws(() => parseNativeGithubHostPolicy(conflict), /conflicting/u)
  const ambiguousNode = policy(); ambiguousNode.repositories[0]!.pulls[0]!.head.nodeId = "R_base"
  assert.throws(() => parseNativeGithubHostPolicy(ambiguousNode), /conflicting/u)
})
