import { contractDigest } from "../src/contract-core.js"
import { digestSource } from "../src/language/digest.js"
import { createNativeGithubProfileHost } from "../src/addons/native-github-profile.js"
import type { NativeGithubPorts } from "../src/addons/native-github.js"
import { createNativeProfileSnapshot } from "../src/addons/native-profile.js"
import { nativeHostBindingDigest } from "../src/addons/native-profile-runtime.js"

export function githubProfileFixture(options: { owner?: string; ports?: NativeGithubPorts; policy?: Record<string, unknown> } = {}) {
  const owner = options.owner ?? "urn:test:github-profile:owner", commit = "a".repeat(40), scopeDigest = contractDigest("github profile scope")
  const actual = { state: "open", repo: { id: 10, node_id: "R_test", full_name: "example/repository" } }, calls: string[] = []
  const host = createNativeGithubProfileHost({ schema: "usl-native-github-host/v1", id: "urn:test:github-profile:host", ownerNamespace: owner,
    scopeDigest, apiBaseUrl: "https://api.example.invalid/", apiVersion: "2022-11-28", authentication: "PUBLIC",
    repositories: [{ serviceId: 10, nodeId: "R_test", nativeRepositoryId: "urn:test:github-profile:native-repo", objectFormat: "sha1", owner: "example", name: "repository", commits: [commit],
      pulls: [{ number: 7, id: 70, nodeId: "PR_test", baseCommit: commit, head: { serviceId: 10, nodeId: "R_test", nativeRepositoryId: "urn:test:github-profile:native-repo", objectFormat: "sha1", commit } }] }], ...options.policy },
  { fetch: async (url, init) => { calls.push(url); return options.ports?.fetch ? options.ports.fetch(url, init) : Response.json(url.endsWith("/pulls/7") ? {
    id: 70, node_id: "PR_test", number: 7, state: actual.state, draft: false, base: { sha: commit, repo: actual.repo }, head: { sha: commit, repo: actual.repo },
  } : url.includes("/git/commits/") ? { sha: commit } : actual.repo) }, ...(options.ports?.getToken === undefined ? {} : { getToken: options.ports.getToken }) })
  const resource = "urn:test:github-profile:pull", representation = "github-pull", url = "https://github.com/example/repository/pull/7"
  const request = { schema: "usl-native-github-request/v1", hostId: host.descriptor.hostId, hostPolicyDigest: host.descriptor.hostPolicyDigest, scopeDigest, repositoryId: 10, operation: "pull-request", number: 7 }
  const graph = JSON.stringify({ schema: "usl-resource-graph/v1", resources: [{ id: resource, types: ["urn:test:PullRequest"], locator: url }], meanings: [], links: [] })
  const environment = { workspaces: {}, checkouts: {}, checkoutPolicies: [], githubPolicies: [{ resource, representation, url, request }] }
  const manifest = { schema: "usl-native-profile/v1", id: "urn:test:github-profile:profile", ownerNamespace: owner, workspaceAliases: [], graphDigest: digestSource(graph),
    bindings: { schema: "usl-resource-bindings/v1", resources: [{ id: resource, representations: [{ id: representation, relation: "documentation", kind: "locator", locator: url }] }] },
    selections: [{ resource, representation }], policy: { id: "urn:test:github-profile:policy", digest: contractDigest("policy") }, requiredSources: [], requiredEvaluators: [], capabilities: [] }
  const snapshot = (m: unknown = manifest, e: unknown = environment) => createNativeProfileSnapshot(m, 1, nativeHostBindingDigest(e))
  return { host, actual, calls, resource, representation, url, request, graph, environment, manifest, snapshot }
}
