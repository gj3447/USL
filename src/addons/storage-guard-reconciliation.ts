/** Read-only CP14 owner adapter. A completed managed run does not prove its business effects. */
import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import { createHash } from "node:crypto"
import { isAbsolute, join, resolve } from "node:path"
import { z } from "zod"
import { contractDigest, contractHash, contractSnapshot, freezeContract } from "../contract-core.js"
import { runCliProcess } from "../cli-process.js"
import { createOwnerOperationIntent, type OwnerStatusQuery } from "./owner-reconciliation.js"

const runId = z.string().regex(/^[a-f0-9]{32}$/u), projectId = z.string().regex(/^[a-f0-9]{16,64}$/u)
const configSchema = z.strictObject({ schema: z.literal("usl-storage-guard-reconciliation-owner/v1"), receiptDirectory: z.string().min(1),
  project: projectId, runIds: z.array(runId).min(1).max(64), scopeDigest: contractHash })
const receiptSchema = z.object({ schema: z.literal("storage-job-receipt/v1"), id: runId, project: projectId,
  label: z.string().min(1).max(128).regex(/^[A-Za-z0-9_.-]+$/u), boot_id: z.uuid(), start_ticks: z.string().regex(/^\d+$/u),
  started_at: z.iso.datetime({ offset: true }), finished_at: z.iso.datetime({ offset: true }).nullable().optional(),
  exit_code: z.number().int().nullable().optional(), reason: z.string().max(1024).optional(), scope_unit: z.string().max(128) })
const ACTION = "observe-managed-run-lifecycle", DOMAIN = "MANAGED_RUN_LIFECYCLE_ONLY", MAX_BYTES = 128 * 1024
const fingerprint = (s: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":")

/** Host-owned registration only. Paths/commands/credentials are never accepted from a history or query. */
export async function createStorageGuardReconciliationOwner(input: unknown) {
  if (process.platform !== "linux") throw new Error("storage guard owner requires Linux")
  const config = configSchema.parse(contractSnapshot(input)), root = resolve(config.receiptDirectory), allowed = new Set(config.runIds)
  if (!isAbsolute(config.receiptDirectory) || root !== config.receiptDirectory || allowed.size !== config.runIds.length) throw new Error("invalid owner registration")
  const ownerId = "urn:storage-guard:project:" + config.project, namespace = "storage-guard:" + config.project
  const directory = await lstat(root, { bigint: true })
  if (!directory.isDirectory() || directory.isSymbolicLink() || await realpath(root) !== root) throw new Error("owner receipt directory must be canonical")
  const assertDirectory = async () => {
    const current = await lstat(root, { bigint: true })
    if (!current.isDirectory() || current.dev !== directory.dev || current.ino !== directory.ino || await realpath(root) !== root) throw new Error("owner receipt directory changed")
  }
  const env: Record<string, string> = { PATH: "/usr/bin:/bin", LC_ALL: "C" }
  for (const key of ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]) if (process.env[key] !== undefined) env[key] = process.env[key]!
  const read = async (id: string, signal: AbortSignal) => {
    signal.throwIfAborted(); runId.parse(id)
    if (!allowed.has(id)) throw new Error("managed run is not registered")
    await assertDirectory(); signal.throwIfAborted()
    const path = join(root, id + ".json"), handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
    try {
      signal.throwIfAborted(); const before = await handle.stat({ bigint: true })
      if (!before.isFile() || before.size > BigInt(MAX_BYTES)) throw new Error("invalid owner record")
      const bytes = Buffer.alloc(MAX_BYTES + 1); let total = 0
      while (total < bytes.length) {
        signal.throwIfAborted(); const r = await handle.read(bytes, total, bytes.length - total, total)
        if (!r.bytesRead) break; total += r.bytesRead
      }
      const after = await handle.stat({ bigint: true }), current = await lstat(path, { bigint: true })
      await assertDirectory(); signal.throwIfAborted()
      if (total > MAX_BYTES || BigInt(total) !== before.size || fingerprint(before) !== fingerprint(after) || !current.isFile() || fingerprint(current) !== fingerprint(after)) throw new Error("owner record changed")
      const body = bytes.subarray(0, total), receipt = receiptSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)))
      if (receipt.id !== id || receipt.project !== config.project || receipt.scope_unit !== `omc-managed-${id}.scope`) throw new Error("owner record scope mismatch")
      return { receipt, sourceDigest: "sha256:" + createHash("sha256").update(body).digest("hex") }
    } finally { await handle.close() }
  }
  const reference = (r: z.infer<typeof receiptSchema>) => {
    const resourceId = "urn:storage-guard:run:" + r.id
    const intent = createOwnerOperationIntent({ schema: "usl-owner-operation-intent/v1", ownerId, action: ACTION, resourceId, namespace, key: r.id,
      payload: { schema: "usl-managed-run-reference/v1", id: r.id, project: r.project, label: r.label, bootId: r.boot_id, startTicks: r.start_ticks, startedAt: r.started_at },
      declaredAt: new Date(r.started_at).toISOString(), meaning: "DERIVED_OWNER_REFERENCE" })
    return { ownerId, action: ACTION, resourceId, effectDomain: DOMAIN, intent }
  }
  return Object.freeze({
    descriptor: freezeContract({ schema: "usl-storage-guard-owner-descriptor/v1", ownerId, scopeDigest: config.scopeDigest, effectDomain: DOMAIN,
      statusMeaning: "LEDGER_RUN_COMPLETED_AND_SCOPE_CURRENTLY_INACTIVE", businessEffects: "NOT_EVALUATED", idempotency: "UNSUPPORTED", conditionalUpdate: "UNSUPPORTED" }),
    reference: async (id: string, signal: AbortSignal) => {
      const { receipt, sourceDigest } = await read(id, signal)
      return freezeContract({ ...reference(receipt), receipt: { sourceDigest, exitCode: receipt.exit_code ?? null, finishedAt: receipt.finished_at ?? null },
        sourceLocator: "urn:storage-guard:receipt:" + id, recordedAt: new Date().toISOString() })
    },
    query: async (context: OwnerStatusQuery, signal: AbortSignal) => {
      signal.throwIfAborted()
      if (context.ownerId !== ownerId || context.scopeDigest !== config.scopeDigest || context.action !== ACTION || context.effectDomain !== DOMAIN ||
          context.operation.namespace !== namespace || !allowed.has(context.operation.key) || context.resourceId !== "urn:storage-guard:run:" + context.operation.key) throw new Error("owner query outside registered scope")
      const first = await read(context.operation.key, signal), binding = reference(first.receipt)
      if (contractDigest(binding.intent.operation) !== contractDigest(context.operation)) throw new Error("owner operation meaning changed")
      const process = await runCliProcess({ executable: "/usr/bin/systemctl", args: ["--user", "show", first.receipt.scope_unit,
        "--property=LoadState", "--property=ActiveState", "--property=SubState"], cwd: root, env, input: "", timeoutMs: 5000, maxOutputBytes: 4096, signal })
      signal.throwIfAborted()
      if (process.reason || process.exitCode !== 0) throw new Error("owner scope observation unavailable")
      const unit: Record<string, string> = {}
      for (const line of process.stdout.trim().split("\n")) {
        const match = /^(LoadState|ActiveState|SubState)=([a-z-]+)$/u.exec(line)
        if (!match || unit[match[1]!] !== undefined) throw new Error("invalid owner scope observation")
        unit[match[1]!] = match[2]!
      }
      if (Object.keys(unit).length !== 3) throw new Error("incomplete owner scope observation")
      const second = await read(context.operation.key, signal)
      if (first.sourceDigest !== second.sourceDigest) throw new Error("owner record changed during observation")
      const r = second.receipt, completed = r.exit_code === 0 && r.reason === "command completed" && r.finished_at !== undefined && r.finished_at !== null &&
        Date.parse(r.finished_at) >= Date.parse(r.started_at) && unit.ActiveState === "inactive" && unit.SubState === "dead" && ["not-found", "loaded"].includes(unit.LoadState!)
      return freezeContract({ schema: "usl-owner-status-observation/v1", ownerId, scopeDigest: config.scopeDigest, effectDomain: DOMAIN, operation: binding.intent.operation,
        outcome: completed ? "APPLIED" : "UNKNOWN", terminal: completed, observedAt: new Date().toISOString(),
        state: { resourceId: binding.resourceId, projection: { schema: "usl-managed-run-current-state/v1", id: r.id, project: r.project, sourceDigest: second.sourceDigest,
          exitCode: r.exit_code ?? null, finishedAt: r.finished_at ?? null, unit, businessEffects: "NOT_EVALUATED", atomicSnapshot: "NOT_CLAIMED" }, token: null },
        evidence: [{ locator: "urn:storage-guard:receipt:" + r.id, digest: second.sourceDigest, kind: "OWNER_STATUS" },
          { locator: "urn:storage-guard:scope:" + r.id, digest: contractDigest(unit), kind: "OWNER_STATE" }] })
    },
  })
}
