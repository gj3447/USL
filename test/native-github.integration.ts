/** Explicit opt-in public API check; not part of test/*.test.ts. Never reads credentials. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createNativeGithubAdapter } from "../src/addons/native-github.js"

const pins = JSON.parse(await readFile(new URL("./fixtures/native-github-public.json", import.meta.url), "utf8")) as {
  repository: { id: number; nodeId: string; owner: string; name: string; commit: string }
  pull: { number: number; id: number; nodeId: string; baseCommit: string; head: { serviceId: number; nodeId: string; commit: string } }
}
const scopeDigest = contractDigest({ publicGithubPins: pins }), nativeId = "urn:usl:public-test:octocat-hello-world"
const adapter = createNativeGithubAdapter({ schema: "usl-native-github-host/v1", id: "urn:usl:public-test:github-host", ownerNamespace: "urn:usl:public-test:scope",
  scopeDigest, apiBaseUrl: "https://api.github.com/", apiVersion: "2022-11-28", authentication: "PUBLIC", timeoutMs: 30_000,
  repositories: [{ serviceId: pins.repository.id, nodeId: pins.repository.nodeId, nativeRepositoryId: nativeId, objectFormat: "sha1",
    owner: pins.repository.owner, name: pins.repository.name, commits: [pins.repository.commit],
    pulls: [{ ...pins.pull, head: { ...pins.pull.head, nativeRepositoryId: "urn:usl:public-test:spaceghost-hello-world", objectFormat: "sha1" } }] }] })
const request = { schema: "usl-native-github-request/v1", hostId: adapter.descriptor.hostId, hostPolicyDigest: adapter.descriptor.hostPolicyDigest,
  scopeDigest, repositoryId: pins.repository.id }

test("P07 public GitHub: observed repository identity corresponds to an independently pinned commit", async () => {
  const result = await adapter.observe({ ...request, operation: "commit", commit: pins.repository.commit })
  assert.equal(result.status, "PASS", JSON.stringify(result))
  assert.equal(result.facts?.repository.id, pins.repository.id)
  assert.equal(result.facts?.observation.kind, "commit")
  if (result.facts?.observation.kind === "commit") assert.equal(result.facts.observation.git.oid, pins.repository.commit)
  assert.equal(result.capabilities.localObjectVerification, "NOT_PERFORMED")
})

test("P07 public GitHub: historic PR identities and base/head Git revisions match independent pins", async () => {
  const result = await adapter.observe({ ...request, operation: "pull-request", number: pins.pull.number })
  assert.equal(result.status, "PASS", JSON.stringify(result))
  assert.equal(result.facts?.observation.kind, "pull-request")
  if (result.facts?.observation.kind === "pull-request") {
    assert.equal(result.facts.observation.id, pins.pull.id)
    assert.equal(result.facts.observation.base.oid, pins.pull.baseCommit)
    assert.equal(result.facts.observation.head.serviceRepositoryId, pins.pull.head.serviceId)
    assert.equal(result.facts.observation.head.oid, pins.pull.head.commit)
  }
  assert.equal(result.requests, 3)
})
