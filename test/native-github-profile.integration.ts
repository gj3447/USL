/** Explicit public read-only GitHub integration; excluded from test/*.test.ts. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { digestSource } from "../src/language/digest.js"
import { createNativeGithubProfileHost } from "../src/addons/native-github-profile.js"
import { createNativeProfileSnapshot } from "../src/addons/native-profile.js"
import { nativeHostBindingDigest, prepareNativeProfileObservation, recheckNativeProfileObservation } from "../src/addons/native-profile-runtime.js"

test("P07 public profile: independently pinned public commit participates in native prepare/recheck", async () => {
  const pins = JSON.parse(await readFile(new URL("./fixtures/native-github-public.json", import.meta.url), "utf8")).repository
  const ownerNamespace = "urn:usl:public-test:github-profile-owner", scopeDigest = contractDigest({ pins, mode: "PUBLIC_READ_ONLY" })
  const host = createNativeGithubProfileHost({ schema: "usl-native-github-host/v1", id: "urn:usl:public-test:github-profile-host", ownerNamespace, scopeDigest,
    apiBaseUrl: "https://api.github.com/", apiVersion: "2022-11-28", authentication: "PUBLIC", timeoutMs: 30_000,
    repositories: [{ serviceId: pins.id, nodeId: pins.nodeId, nativeRepositoryId: "urn:usl:public-test:octocat-hello-world", objectFormat: "sha1", owner: pins.owner, name: pins.name, commits: [pins.commit], pulls: [] }] })
  const resource = "urn:usl:public-test:github-commit", representation = "github-commit", url = `https://github.com/${pins.owner}/${pins.name}/commit/${pins.commit}`
  const graph = JSON.stringify({ schema: "usl-resource-graph/v1", resources: [{ id: resource, types: ["urn:usl:public-test:Commit"], locator: url }], meanings: [], links: [] })
  const environment = { workspaces: {}, checkouts: {}, checkoutPolicies: [], githubPolicies: [{ resource, representation, url, request: {
    schema: "usl-native-github-request/v1", hostId: host.descriptor.hostId, hostPolicyDigest: host.descriptor.hostPolicyDigest, scopeDigest, repositoryId: pins.id, operation: "commit", commit: pins.commit,
  } }] }
  const snapshot = createNativeProfileSnapshot({ schema: "usl-native-profile/v1", id: "urn:usl:public-test:github-profile", ownerNamespace,
    workspaceAliases: [], graphDigest: digestSource(graph), bindings: { schema: "usl-resource-bindings/v1", resources: [{ id: resource, representations: [{ id: representation, relation: "documentation", kind: "locator", locator: url }] }] },
    selections: [{ resource, representation }], policy: { id: "urn:usl:public-test:policy", digest: scopeDigest }, requiredSources: [], requiredEvaluators: [], capabilities: [],
  }, 1, nativeHostBindingDigest(environment))
  try {
    const p = await prepareNativeProfileObservation(graph, snapshot, environment, 16, [host])
    assert.equal(p.report.status, "PASS", JSON.stringify(p.report)); assert.equal((await recheckNativeProfileObservation(p)).status, "PASS")
    host.revoke(); assert.equal((await recheckNativeProfileObservation(p)).status, "HOLD")
  } finally { host.revoke() }
})
