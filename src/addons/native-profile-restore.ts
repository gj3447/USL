/** P04: owner-selected, freshly verified dirty restore -> existing profile registry CAS. */
import { z } from "zod"
import { contractDigest, contractHash, contractSnapshot, freezeContract } from "../contract-core.js"
import { rebindGitStateRestore } from "./portable-transfer-git-state-bindings.js"
import { recheckGitStateRestore, type GitStateRestoreResult } from "./portable-transfer-git-state-restore.js"
import { importGitStatePackage, parseGitStatePackageImport } from "./portable-transfer-git-package.js"
import { parseNativeProfileEnvironment, switchNativeProfile } from "./native-profile-runtime.js"
import type { NativeProfileStore } from "./native-profile-store.js"

const id = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/u).max(256)
const label = z.string().min(1).max(512)
const activationSchema = z.strictObject({ expectedStateDigest: contractHash, graph: z.string().max(1024 * 1024),
  currentEnvironment: z.unknown(), targetEnvironment: z.unknown(), workspaces: z.record(label, id),
  selections: z.array(z.strictObject({ resource: z.string().min(1).max(4096), bindingRepresentation: id,
    nativeId: label, revisionId: z.string().regex(/^urn:usl:git-state:[a-f0-9]{64}$/u), representationId: label, worktreeId: label })).min(1).max(1024),
  maxResources: z.number().int().min(1).max(128).default(16), maxDurationMs: z.number().int().min(1).max(300_000).default(60_000) })
const hold = (reason: string) => freezeContract({ status: "HOLD" as const, reason })
const conflict = () => freezeContract({ status: "CONFLICT" as const, reason: "STALE_STATE" })
const same = (a: unknown, b: unknown) => contractDigest(a) === contractDigest(b)

/** Target roots/policies are explicit owner input. Never drop an unselected mapping or relax a policy implicitly. */
export async function activateRestoredNativeProfile(store: NativeProfileStore, restore: GitStateRestoreResult, input: unknown) {
  const r = activationSchema.parse(contractSnapshot(input, 4 * 1024 * 1024))
  const end = Date.now() + r.maxDurationMs
  const source = parseNativeProfileEnvironment(r.currentEnvironment), target = parseNativeProfileEnvironment(r.targetEnvironment)
  const read = store.read.bind(store), activate = store.activate.bind(store)
  const current = await read()
  if (current.digest !== r.expectedStateDigest) return conflict()
  if (current.active === null || current.executionGate !== undefined) return hold("ACTIVE_PROFILE_REQUIRED_WITHOUT_EXECUTION_GATE")
  if (current.active.hostBindingDigest !== contractDigest(source)) return hold("SOURCE_HOST_MAPPING_MISMATCH")
  try { await recheckGitStateRestore(restore) } catch { return hold("RESTORE_RECHECK_FAILED") }
  if (restore.manifest.ownerNamespace !== current.ownerNamespace) return hold("RESTORE_OWNER_MISMATCH")
  const manifest = current.active.manifest
  if (r.selections.some(s => !manifest.selections.some(v => v.resource === s.resource && v.representation === s.bindingRepresentation))) return hold("RESTORE_SELECTION_NOT_ACTIVE")
  let proposal: Awaited<ReturnType<typeof rebindGitStateRestore>>
  try { proposal = await rebindGitStateRestore(restore, { bindings: manifest.bindings, workspaces: r.workspaces, selections: r.selections }) }
  catch { return hold("RESTORE_BINDING_PROPOSAL_REJECTED") }
  const selected = new Set(r.selections.map(s => s.resource))
  const expectedWorkspaces = { ...source.workspaces, ...proposal.workspaces }
  if (!same(target.workspaces, expectedWorkspaces)) return hold("UNSELECTED_WORKSPACE_CHANGE")
  if (!same(target.httpPolicies, source.httpPolicies)) return hold("HTTP_POLICY_CHANGE_OUTSIDE_RESTORE")
  if (!same(target.checkoutPolicies.filter(p => !selected.has(p.resource)), source.checkoutPolicies.filter(p => !selected.has(p.resource)))) return hold("UNSELECTED_CHECKOUT_POLICY_CHANGE")
  const expectedCheckouts = { ...source.checkouts }
  for (const prior of source.checkoutPolicies.filter(p => selected.has(p.resource))) {
    if (!target.checkoutPolicies.some(p => p.resource === prior.resource)) return hold("CHECKOUT_POLICY_REMOVED")
  }
  for (const policy of target.checkoutPolicies.filter(p => selected.has(p.resource))) {
    const selection = r.selections.find(s => s.resource === policy.resource)
    if (!selection || policy.representation !== selection.bindingRepresentation || policy.expectedHead.kind !== "COMMIT") return hold("RESTORE_CHECKOUT_POLICY_MISMATCH")
    const restored = restore.worktrees.find(w => w.worktreeId === selection.worktreeId)
    const workspace = r.workspaces[selection.worktreeId]
    if (!restored || !workspace || policy.expectedHead.value !== restored.head) return hold("RESTORE_CHECKOUT_HEAD_MISMATCH")
    if (source.checkoutPolicies.some(p => !selected.has(p.resource) && p.checkoutId === policy.checkoutId)) return hold("UNSELECTED_CHECKOUT_ID_REUSE")
    expectedCheckouts[policy.checkoutId] = { workspace, root: proposal.workspaces[workspace]! }
  }
  if (!same(target.checkouts, expectedCheckouts)) return hold("CHECKOUT_REGISTRATION_OUTSIDE_RESTORE")
  const updatedManifest = { ...manifest, bindings: proposal.bindings,
    workspaceAliases: [...new Set([...manifest.workspaceAliases, ...Object.keys(proposal.workspaces)])].sort() }
  // Recheck all restored state, including unselected index/worktree bytes, at
  // the final owner commit boundary. An unknown CAS outcome retains the restore.
  const guarded: NativeProfileStore = { ...store, read, activate: async (expected, snapshot) => {
    if (Date.now() >= end) return hold("ACTIVATION_DEADLINE_EXCEEDED")
    try { await recheckGitStateRestore(restore) } catch { return hold("RESTORE_CHANGED_BEFORE_ACTIVATION") }
    if (Date.now() >= end) return hold("ACTIVATION_DEADLINE_EXCEEDED")
    return activate(expected, snapshot)
  } }
  const result = await switchNativeProfile(guarded, { expectedStateDigest: r.expectedStateDigest, graph: r.graph,
    manifest: updatedManifest, environment: target, maxResources: r.maxResources })
  if (result.status !== "COMMITTED") return result
  return freezeContract({ ...result, registration: "OWNER_PROFILE_CAS" as const, bindingProposalDigest: proposal.digest,
    stateReceipts: restore.stateReceipts, consistency: "RESTORE_RECHECKS_THEN_OWNER_CAS_NON_ATOMIC" as const })
}

/** Optional import prerequisite; failures after import retain inspectable files without activating the profile. */
export async function restoreAndActivateNativeProfile(store: NativeProfileStore, input: unknown) {
  const r = z.strictObject({ restore: z.unknown(), activation: z.unknown() }).parse(contractSnapshot(input, 8 * 1024 * 1024))
  const request = parseGitStatePackageImport(r.restore), activation = activationSchema.parse(r.activation)
  const end = Date.now() + activation.maxDurationMs
  const current = await store.read()
  if (current.digest !== activation.expectedStateDigest) return conflict()
  if (request.allowedOwnerNamespace !== current.ownerNamespace) return hold("RESTORE_OWNER_MISMATCH")
  if (current.active === null || current.executionGate !== undefined) return hold("ACTIVE_PROFILE_REQUIRED_WITHOUT_EXECUTION_GATE")
  // Validate both mappings before creating a restore; later activation verifies
  // their exact permitted delta against the opaque restore handle.
  const source = parseNativeProfileEnvironment(activation.currentEnvironment)
  parseNativeProfileEnvironment(activation.targetEnvironment)
  if (current.active.hostBindingDigest !== contractDigest(source)) return hold("SOURCE_HOST_MAPPING_MISMATCH")
  if (Date.now() >= end) return hold("ACTIVATION_DEADLINE_EXCEEDED")
  const restore = await importGitStatePackage({ ...request, maxDurationMs: Math.min(request.maxDurationMs, Math.max(1, end - Date.now())) })
  const result = Date.now() >= end ? hold("ACTIVATION_DEADLINE_EXCEEDED")
    : await activateRestoredNativeProfile(store, restore, { ...activation, maxDurationMs: Math.max(1, end - Date.now()) })
  return freezeContract({ ...result, restore, restoration: "VERIFIED_AT_IMPORT" as const,
    retention: "RETAINED_IF_ACTIVATION_HELD_OR_UNKNOWN" as const })
}
