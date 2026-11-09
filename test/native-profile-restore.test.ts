import assert from "node:assert/strict"
import { lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { digestSource } from "../src/language/digest.js"
import { createNativeProfileSnapshot } from "../src/addons/native-profile.js"
import { openNativeProfileStore } from "../src/addons/native-profile-store.js"
import { nativeHostBindingDigest } from "../src/addons/native-profile-runtime.js"
import { activateRestoredNativeProfile, restoreAndActivateNativeProfile } from "../src/addons/native-profile-restore.js"
import { exportGitStatePackage, gitStateRevisionId, importGitStatePackage } from "../src/addons/portable-transfer-git-package.js"
import { resolveResourceRepresentation } from "../src/resource-bindings.js"
import { byteDigest } from "./clean-git-fixture.js"
import { dirtyPackageFixture } from "./git-state-package-fixture.js"

async function bytesIn(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const path of await readdir(root, { recursive: true })) {
    const stat = await lstat(join(root, path))
    result[path] = `${stat.mode}:${stat.isFile() ? byteDigest(await readFile(join(root, path))) : 'directory'}`
  }
  return result
}

async function fixture(t: TestContext) {
  const f = await dirtyPackageFixture(t), packed = await exportGitStatePackage(f.request)
  const fixed = join(f.root, "fixed"); await mkdir(fixed); await writeFile(join(fixed, "unchanged.txt"), "unchanged")
  const note = "urn:restore:note", extra = "urn:restore:extra"
  const graph = JSON.stringify({ schema: "usl-resource-graph/v1", resources: [note, extra].map(id => ({ id, types: ["urn:test:Document"], locator: `https://example.test/${id.split(":").at(-1)}` })),
    meanings: [{ id: "supports", description: "note supports extra" }], links: [{ id: "relation", meaning: "supports", participants: [{ role: "note", resource: note }, { role: "extra", resource: extra }] }], provenance: { sources: [note] } })
  const revision = gitStateRevisionId(packed.manifest.state.receiptDigest)
  const manifest = { schema: "usl-native-profile/v1", id: "urn:test:restore-profile", ownerNamespace: "urn:example:owner", workspaceAliases: ["source", "fixed"],
    bindings: { schema: "usl-resource-bindings/v1", resources: [
      { id: note, representations: [{ id: "note_live", relation: "working-copy", kind: "workspace", workspace: "source", path: "note.txt", digest: byteDigest(Buffer.from("working\n")) },
        { id: "note_docs", relation: "documentation", kind: "locator", locator: "https://example.test/note" }] },
      { id: extra, representations: [{ id: "extra_file", relation: "documentation", kind: "workspace", workspace: "fixed", path: "unchanged.txt" }] }] },
    selections: [{ resource: note, representation: "note_live" }, { resource: extra, representation: "extra_file" }], graphDigest: digestSource(graph),
    policy: { id: "urn:test:policy", digest: contractDigest({ policy: "owner" }) }, requiredSources: [], requiredEvaluators: [], capabilities: [] }
  const policy = { resource: note, representation: "note_live", checkoutId: "source_checkout", expectedHead: { kind: "COMMIT", value: f.head }, dirtyPolicy: "ALLOW_DIRTY" }
  const currentEnvironment = { workspaces: { source: f.source, fixed }, checkouts: { source_checkout: { workspace: "source", root: f.source } }, checkoutPolicies: [policy] }
  const destination = join(f.output, "restored"), restoredRoot = join(destination, "worktrees/main")
  const targetEnvironment = { workspaces: { ...currentEnvironment.workspaces, restored: restoredRoot },
    checkouts: { ...currentEnvironment.checkouts, restored_checkout: { workspace: "restored", root: restoredRoot } }, checkoutPolicies: [{ ...policy, checkoutId: "restored_checkout" }] }
  const snapshot = createNativeProfileSnapshot(manifest, 1, nativeHostBindingDigest(currentEnvironment))
  const store = await openNativeProfileStore({ directory: join(f.root, "registry"), ownerNamespace: "urn:example:owner", initialSnapshot: snapshot })
  const before = await store.read()
  const restore = { schema: "usl-git-state-package-import/v1", artifactPath: packed.artifactPath, expectedPackageDigest: packed.packageDigest,
    allowedOwnerNamespace: "urn:example:owner", expectedRepositoryId: "repo", expectedWorktreeId: "main", destinationParent: f.output,
    destinationName: "restored", worktreePath: "main", freshnessMode: "LOCAL_BRANCH",
    files: [{ nativeId: "note", representationId: "note-restored", path: "note.txt", expectedByteDigest: byteDigest(Buffer.from("working\n")), expectedByteLength: 8 }] }
  const activation = { expectedStateDigest: before.digest, graph, currentEnvironment, targetEnvironment, workspaces: { main: "restored" },
    selections: [{ resource: note, bindingRepresentation: "note_live", nativeId: "note", revisionId: revision, representationId: "note-restored", worktreeId: "main" }] }
  return { ...f, packed, manifest, graph, store, before, destination, restoredRoot, restore, activation }
}

test("P04 restores dirty state then registers only selected bindings through owner profile CAS", async t => {
  const f = await fixture(t); await rm(f.source, { recursive: true })
  let beforeObservation: Record<string, string> = {}, reads = 0
  const observingStore = { ...f.store, read: async () => {
    if (++reads === 3) beforeObservation = await bytesIn(f.destination)
    return f.store.read()
  } }
  const result = await restoreAndActivateNativeProfile(observingStore, { restore: f.restore, activation: f.activation })
  const afterObservation = await bytesIn(f.destination)
  const changed = Object.keys({ ...beforeObservation, ...afterObservation }).filter(path => beforeObservation[path] !== afterObservation[path])
  assert.equal(result.status, "COMMITTED", `${"reason" in result ? result.reason : ""}; changed=${JSON.stringify(changed)}`)
  assert.deepEqual(afterObservation, beforeObservation, "read-only activation must preserve the complete restore")
  if (result.status !== "COMMITTED") return
  const current = await f.store.read(); assert.equal(current.generation, 2)
  assert.equal(current.active?.manifest.id, f.manifest.id)
  assert.deepEqual(current.active?.manifest.bindings.resources[1], f.manifest.bindings.resources[1])
  assert.deepEqual(current.active?.manifest.bindings.resources[0]?.representations[1], f.manifest.bindings.resources[0]?.representations[1])
  assert.deepEqual(current.active?.manifest.selections, f.manifest.selections)
  assert.equal(current.active?.manifest.graphDigest, f.manifest.graphDigest)
  assert.deepEqual(result.compilation.graph.links, JSON.parse(f.graph).links)
  const resolved = await resolveResourceRepresentation(current.active!.manifest.bindings, { resource: "urn:restore:note", representation: "note_live" }, { workspaces: f.activation.targetEnvironment.workspaces })
  assert.equal(resolved.path, join(f.restoredRoot, "note.txt"))
  assert.equal(await readFile(join(f.restoredRoot, "note.txt"), "utf8"), "working\n")
  assert.equal((await restoreAndActivateNativeProfile(f.store, { restore: f.restore, activation: f.activation })).status, "CONFLICT")
  assert.equal((await f.store.read()).generation, 2)
})

test("P04 refuses stale state or another owner before creating a restore", async t => {
  const f = await fixture(t)
  const stale = await restoreAndActivateNativeProfile(f.store, { restore: f.restore, activation: { ...f.activation, expectedStateDigest: "sha256:" + "0".repeat(64) } })
  assert.equal(stale.status, "CONFLICT")
  const wrong = await restoreAndActivateNativeProfile(f.store, { restore: { ...f.restore, allowedOwnerNamespace: "urn:other:owner" }, activation: f.activation })
  assert.equal(wrong.status, "HOLD")
  await assert.rejects(readFile(join(f.destination, "restore.json")), { code: "ENOENT" })
  assert.equal((await f.store.read()).digest, f.before.digest)
})

test("P04 retains a verified restore when activation would change an unselected root or remove a policy", async t => {
  for (const change of ["root", "policy"] as const) {
    const f = await fixture(t)
    const target = change === "root" ? { ...f.activation.targetEnvironment, workspaces: { ...f.activation.targetEnvironment.workspaces, fixed: f.output } }
      : { ...f.activation.targetEnvironment, checkoutPolicies: [] }
    const result = await restoreAndActivateNativeProfile(f.store, { restore: f.restore, activation: { ...f.activation, targetEnvironment: target } })
    assert.equal(result.status, "HOLD"); assert.ok("restore" in result)
    assert.equal("reason" in result ? result.reason : "", change === "root" ? "UNSELECTED_WORKSPACE_CHANGE" : "CHECKOUT_POLICY_REMOVED")
    assert.equal((await f.store.read()).digest, f.before.digest)
    assert.equal(await readFile(join(f.restoredRoot, "note.txt"), "utf8"), "working\n")
  }
})

test("P04 rejects serialized or stale restore handles without registering paths", async t => {
  const f = await fixture(t), restore = await importGitStatePackage(f.restore)
  assert.deepEqual(await activateRestoredNativeProfile(f.store, structuredClone(restore), f.activation), { status: "HOLD", reason: "RESTORE_RECHECK_FAILED" })
  await writeFile(join(f.restoredRoot, "run.sh"), "changed unselected file")
  assert.deepEqual(await activateRestoredNativeProfile(f.store, restore, f.activation), { status: "HOLD", reason: "RESTORE_RECHECK_FAILED" })
  assert.equal((await f.store.read()).digest, f.before.digest)
})

test("P04 rechecks the complete restore again at the final CAS boundary", async t => {
  const f = await fixture(t), restore = await importGitStatePackage(f.restore)
  let reads = 0
  const changed = { ...f.store, read: async () => {
    if (++reads === 2) await writeFile(join(f.restoredRoot, "run.sh"), "changed between proposal and activation")
    return f.store.read()
  } }
  const result = await activateRestoredNativeProfile(changed, restore, f.activation)
  assert.equal(result.status, "HOLD")
  assert.equal("reason" in result ? result.reason : "", "RESTORE_CHANGED_BEFORE_ACTIVATION")
  assert.equal((await f.store.read()).digest, f.before.digest)
})

test("P04 cumulative activation deadline cannot activate a late result", async t => {
  const f = await fixture(t), restore = await importGitStatePackage(f.restore)
  const result = await activateRestoredNativeProfile(f.store, restore, { ...f.activation, maxDurationMs: 1 })
  assert.deepEqual(result, { status: "HOLD", reason: "ACTIVATION_DEADLINE_EXCEEDED" })
  assert.equal((await f.store.read()).digest, f.before.digest)
})

test("P04 reports an unknown owner commit without retrying or deleting restored evidence", async t => {
  const f = await fixture(t); let calls = 0
  const uncertain = { ...f.store, activate: async (...args: Parameters<typeof f.store.activate>) => {
    calls++; await f.store.activate(...args)
    return { status: "COMMIT_UNKNOWN" as const, reason: "SIMULATED_RESPONSE_LOSS_AFTER_COMMIT" }
  } }
  const result = await restoreAndActivateNativeProfile(uncertain, { restore: f.restore, activation: f.activation })
  assert.equal(result.status, "COMMIT_UNKNOWN"); assert.equal(calls, 1)
  assert.equal((await f.store.read()).generation, 2)
  assert.equal(await readFile(join(f.restoredRoot, "note.txt"), "utf8"), "working\n")
})

test("P04 preserves a concurrent owner CAS conflict and does not activate twice", async t => {
  const f = await fixture(t), restore = await importGitStatePackage(f.restore)
  const raced = { ...f.store, activate: async (...args: Parameters<typeof f.store.activate>) => {
    const state = await f.store.read(); await f.store.withdraw(state.digest)
    return f.store.activate(...args)
  } }
  const result = await activateRestoredNativeProfile(raced, restore, f.activation)
  assert.equal(result.status, "CONFLICT", "reason" in result ? result.reason : ""); assert.equal((await f.store.read()).active, null)
})
