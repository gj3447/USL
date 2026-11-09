/** CP13: signed peer epochs and archive-backed payload compaction. No file deletion or durable owner CAS. */
import { createHash, createPublicKey, randomUUID, verify, type KeyObject } from "node:crypto"
import { performance } from "node:perf_hooks"
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { combineRevisionHistories, createRevisionHistory, inspectRevisionHistory, parseRevisionHistory, type RevisionHistory, type RevisionPayload, type RevisionRecord } from "./revision-merge.js"

const META = 4 * 1024 * 1024, id = contractIri.max(512), hash = contractHash
const integer = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), milliseconds = z.number().int().nonnegative().max(8_640_000_000_000_000)
const publicKeySchema = z.strictObject({ id, spkiBase64: z.string().min(1).max(2048) })
const policyBody = z.strictObject({ schema: z.literal("usl-revision-retention-policy/v1"), id, version: integer, ownerNamespace: id,
  membership: z.enum(["CLOSED", "OPEN"]), replicationScope: z.literal("WHOLE_OWNER_HISTORY"), ownerKey: publicKeySchema,
  peers: z.array(z.strictObject({ id, key: publicKeySchema })).max(64), minRetentionMs: z.number().int().min(0).max(315_360_000_000),
  ackTtlMs: z.number().int().min(1).max(300_000), minReclaimBytes: z.number().int().min(1).max(2 * 1024 * 1024).default(1),
  archiveTimeoutMs: z.number().int().min(1).max(60_000).default(15_000), maxArchiveAttempts: z.number().int().min(1).max(16).default(3),
  maxArchiveReads: z.number().int().min(1).max(1024).default(128), maxChallenges: z.number().int().min(1).max(4096).default(1024),
  maxPendingChallenges: z.number().int().min(1).max(256).default(128), maxPlans: z.number().int().min(1).max(128).default(16),
  maxPendingBytes: z.number().int().min(1).max(32 * 1024 * 1024).default(16 * 1024 * 1024) })
const policySchema = policyBody.extend({ digest: hash })
export type RevisionRetentionPolicy = Readonly<z.infer<typeof policySchema>>
const challengeSchema = z.strictObject({ schema: z.literal("usl-revision-peer-challenge/v1"), id, ownerNamespace: id, policyDigest: hash,
  peerId: id, keyId: id, incarnation: id, kind: z.enum(["JOIN", "ACK"]), epoch: integer, anchorDigest: hash, historyDigest: hash,
  issuedAtWallMs: milliseconds, ttlMs: z.number().int().min(1).max(300_000), acknowledgement: z.literal("RECEIVED_HISTORY_ASSERTION_NOT_DURABILITY_PROOF") })
export type RevisionPeerChallenge = Readonly<z.infer<typeof challengeSchema>>
const acknowledgementSchema = z.strictObject({ challenge: challengeSchema, signatureBase64: z.string().length(88) })
export type RevisionPeerAcknowledgement = Readonly<z.infer<typeof acknowledgementSchema>>
const archiveBody = z.strictObject({ schema: z.literal("usl-revision-payload-archive/v1"), ownerNamespace: id, payloads: z.array(z.unknown()).min(1).max(4096) })
const checkpointBody = z.strictObject({ schema: z.literal("usl-revision-checkpoint/v1"), ownerNamespace: id, policyDigest: hash, operationId: id,
  fromEpoch: integer, toEpoch: integer, previousAnchor: hash, basisHistoryDigest: hash, hydratedHistoryDigest: hash,
  revisions: z.array(z.unknown()).max(4096), activePayloads: z.array(z.unknown()).max(4096),
  archive: z.strictObject({ byteDigest: hash, bytes: z.number().int().min(1).max(META), payloads: z.array(z.strictObject({ digest: hash, bytes: z.number().int().min(0).max(1024 * 1024) })).min(1).max(4096) }),
  retention: z.strictObject({ minimumMs: z.number().int().nonnegative(), observations: z.array(z.strictObject({ payloadDigest: hash, inactiveForMs: milliseconds })).min(1).max(4096),
    clockBasis: z.literal("OWNER_MONOTONIC_OBSERVATION") }),
  acknowledgements: z.array(z.strictObject({ envelope: acknowledgementSchema, ageAtValidationMs: milliseconds })).max(64),
  validatedAtWallMs: milliseconds, preservation: z.literal("ALL_HEADERS_TOMBSTONES_AND_OPERATIONS_RETAINED"),
  archiveVerification: z.literal("EXACT_READBACK_REQUIRED_BEFORE_SIGNING"), activation: z.literal("IN_MEMORY_ONLY_NOT_DURABLE_OWNER_CAS") })
const checkpointSchema = checkpointBody.extend({ ownerSignatureBase64: z.string().length(88), digest: hash })
export type RevisionCheckpoint = Readonly<z.infer<typeof checkpointSchema>>
export class RevisionRetentionError extends Error {
  constructor(readonly code: string) { super(code); this.name = "RevisionRetentionError" }
}
function fail(code: string): never { throw new RevisionRetentionError(code) }
const sha = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
function canonicalBase64(value: string, size?: number) {
  const bytes = Buffer.from(value, "base64")
  if (bytes.toString("base64") !== value || (size !== undefined && bytes.length !== size)) fail("NONCANONICAL_SIGNATURE_OR_KEY")
  return bytes
}
function publicKey(input: z.infer<typeof publicKeySchema>): KeyObject {
  try {
    const raw = canonicalBase64(input.spkiBase64), key = createPublicKey({ key: raw, format: "der", type: "spki" })
    if (key.asymmetricKeyType !== "ed25519" || !key.export({ format: "der", type: "spki" }).equals(raw)) fail("ED25519_PUBLIC_KEY_REQUIRED")
    return key
  } catch (error) { if (error instanceof RevisionRetentionError) throw error; return fail("INVALID_PUBLIC_KEY") }
}
function unique(values: readonly string[], code: string) { if (new Set(values).size !== values.length) fail(code) }
const signedMessage = (domain: string, body: unknown) => Buffer.from(domain + "\n" + contractDigest(body), "utf8")
export function revisionPeerAcknowledgementMessage(input: unknown): Uint8Array {
  return signedMessage("USL_REVISION_PEER_ACK_V1", challengeSchema.parse(contractSnapshot(input)))
}
export function createRevisionRetentionPolicy(input: unknown): RevisionRetentionPolicy {
  const p = policyBody.parse(contractSnapshot(input, 256 * 1024))
  unique(p.peers.map(peer => peer.id), "DUPLICATE_PEER")
  unique([p.ownerKey.id, ...p.peers.map(peer => peer.key.id)], "DUPLICATE_KEY_ID")
  const keys = [p.ownerKey, ...p.peers.map(peer => peer.key)]
  keys.forEach(publicKey); unique(keys.map(key => key.spkiBase64), "SHARED_OWNER_OR_PEER_KEY")
  p.peers.sort((a, b) => compare(a.id, b.id))
  return freezeContract({ ...p, digest: contractDigest(p) })
}
function parsePolicy(input: unknown) {
  const { digest, ...body } = policySchema.parse(contractSnapshot(input, 256 * 1024)), p = createRevisionRetentionPolicy(body)
  if (p.digest !== digest) fail("RETENTION_POLICY_PIN_MISMATCH")
  return p
}
function verifyAck(envelope: RevisionPeerAcknowledgement, policy: RevisionRetentionPolicy) {
  const c = envelope.challenge, peer = policy.peers.find(p => p.id === c.peerId && p.key.id === c.keyId)
  if (!peer || c.ownerNamespace !== policy.ownerNamespace || c.policyDigest !== policy.digest || c.ttlMs !== policy.ackTtlMs) fail("ACK_SCOPE_MISMATCH")
  if (!verify(null, revisionPeerAcknowledgementMessage(c), publicKey(peer.key), canonicalBase64(envelope.signatureBase64, 64))) fail("ACK_SIGNATURE_INVALID")
}
export function verifyRevisionCheckpoint(input: unknown, policyInput: unknown, expectedDigest: string): RevisionCheckpoint {
  const policy = parsePolicy(policyInput), p = checkpointSchema.parse(contractSnapshot(input, META)), { digest, ownerSignatureBase64, ...body } = p
  if (contractDigest({ ...body, ownerSignatureBase64 }) !== digest || digest !== hash.parse(expectedDigest)) fail("CHECKPOINT_PIN_MISMATCH")
  if (p.ownerNamespace !== policy.ownerNamespace || p.policyDigest !== policy.digest || policy.membership !== "CLOSED" || p.toEpoch !== p.fromEpoch + 1) fail("CHECKPOINT_SCOPE_MISMATCH")
  if (!verify(null, signedMessage("USL_REVISION_CHECKPOINT_V1", body), publicKey(policy.ownerKey), canonicalBase64(ownerSignatureBase64, 64))) fail("CHECKPOINT_SIGNATURE_INVALID")
  unique(p.acknowledgements.map(a => a.envelope.challenge.peerId), "DUPLICATE_ACK")
  if (p.acknowledgements.length !== policy.peers.length) fail("CHECKPOINT_ACK_COVERAGE_MISSING")
  for (const ack of p.acknowledgements) {
    verifyAck(ack.envelope, policy)
    const c = ack.envelope.challenge
    if (c.epoch !== p.fromEpoch || c.anchorDigest !== p.previousAnchor || c.historyDigest !== p.basisHistoryDigest || ack.ageAtValidationMs >= policy.ackTtlMs) fail("CHECKPOINT_ACK_SCOPE_OR_AGE")
  }
  unique(p.archive.payloads.map(p => p.digest), "DUPLICATE_ARCHIVE_PAYLOAD")
  unique(p.retention.observations.map(p => p.payloadDigest), "DUPLICATE_RETENTION_OBSERVATION")
  if (p.retention.minimumMs !== policy.minRetentionMs || p.retention.observations.length !== p.archive.payloads.length ||
      p.archive.payloads.some(v => !p.retention.observations.some(r => r.payloadDigest === v.digest && r.inactiveForMs >= policy.minRetentionMs))) fail("RETENTION_EVIDENCE_MISSING")
  if (p.archive.payloads.reduce((n, p) => n + p.bytes, 0) < policy.minReclaimBytes) fail("RECLAIM_BUDGET_NOT_MET")
  return freezeContract(p)
}
/** A checkpoint and its exact archive reconstruct both source and next-epoch bytes. No current owner authority is inferred. */
export function hydrateRevisionCheckpoint(checkpointInput: unknown, archiveBytes: Uint8Array, pins: unknown, revisionLimits: unknown = {}) {
  const r = z.strictObject({ policy: z.unknown(), expectedCheckpointDigest: hash }).parse(contractSnapshot(pins, 256 * 1024))
  const checkpoint = verifyRevisionCheckpoint(checkpointInput, r.policy, r.expectedCheckpointDigest)
  if (!(archiveBytes instanceof Uint8Array) || archiveBytes.byteLength !== checkpoint.archive.bytes || archiveBytes.byteLength > META) fail("ARCHIVE_BYTE_LIMIT")
  const bytes = Buffer.from(archiveBytes)
  if (sha(bytes) !== checkpoint.archive.byteDigest) fail("ARCHIVE_BYTE_DIGEST_MISMATCH")
  let value: unknown
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) } catch { return fail("INVALID_ARCHIVE_JSON") }
  const archive = archiveBody.parse(value)
  if (archive.ownerNamespace !== checkpoint.ownerNamespace) fail("ARCHIVE_OWNER_MISMATCH")
  const before = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: checkpoint.ownerNamespace, epoch: checkpoint.fromEpoch,
    revisions: checkpoint.revisions, payloads: [...checkpoint.activePayloads, ...archive.payloads] }, revisionLimits)
  if (before.digest !== checkpoint.basisHistoryDigest || inspectRevisionHistory(before, revisionLimits).integrity !== "READY") fail("CHECKPOINT_BASIS_MISMATCH")
  const archived = new Set(checkpoint.archive.payloads.map(p => p.digest))
  const actualArchive = archive.payloads as RevisionPayload[], active = checkpoint.activePayloads as RevisionPayload[]
  unique(active.map(p => p.digest), "DUPLICATE_ACTIVE_PAYLOAD")
  unique((checkpoint.revisions as RevisionRecord[]).map(r => r.digest), "DUPLICATE_CHECKPOINT_REVISION")
  if (actualArchive.length !== archived.size || active.some(p => archived.has(p.digest)) || actualArchive.some(p => !checkpoint.archive.payloads.some(q => q.digest === p.digest && q.bytes === p.bytes))) fail("ARCHIVE_PARTITION_MISMATCH")
  const analysis = inspectRevisionHistory(before, revisionLimits), frontier = new Set(analysis.resources.flatMap(r => r.frontier.map(p => p.digest)))
  if (before.revisions.some(r => frontier.has(r.digest) && r.representations.some(p => archived.has(p.byteDigest)))) fail("FRONTIER_PAYLOAD_WAS_ARCHIVED")
  const history = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: before.ownerNamespace, epoch: checkpoint.toEpoch,
    revisions: before.revisions, payloads: before.payloads }, revisionLimits)
  if (history.digest !== checkpoint.hydratedHistoryDigest) fail("HYDRATED_HISTORY_PIN_MISMATCH")
  return freezeContract({ history, checkpointDigest: checkpoint.digest, archiveByteDigest: checkpoint.archive.byteDigest,
    sourceBytes: "PRESERVED" as const, freshness: "HISTORICAL_CHECKPOINT_ONLY" as const, authority: "NOT_GRANTED" as const })
}

export interface RevisionRetentionPorts {
  /** Trusted owner store. Must honor maxBytes/signal; no path or URL is provided by peers. */
  readonly readArchive: (request: Readonly<{ ownerNamespace: string; policyDigest: string; byteDigest: string; maxBytes: number }>, signal: AbortSignal) => Promise<Uint8Array | null>
  /** Private host key/HSM callback. The private key never enters any JSON contract. */
  readonly signCheckpoint: (message: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>
  readonly monotonicNow?: () => number
  readonly wallNow?: () => number
}
export interface RevisionPeerContext { readonly peerId: string; readonly incarnation: string; readonly epoch: number; readonly anchorDigest: string; readonly limitation: "OWNER_CHANNEL_CONTEXT_NOT_PORTABLE_CREDENTIAL" }
export interface PreparedRevisionCompaction { readonly operationId: string; readonly basisHistoryDigest: string; readonly archiveByteDigest: string; readonly payloadCount: number; readonly limitation: "PROCESS_LOCAL_COMPACTION_PLAN" }
export function createRevisionRetentionController(config: unknown, ports: RevisionRetentionPorts) {
  const c = z.strictObject({ policy: z.unknown(), history: z.unknown(), expectedHistoryDigest: hash, anchorDigest: hash.optional(), revisionLimits: z.unknown().optional() }).parse(contractSnapshot(config, 5 * 1024 * 1024))
  const policy = parsePolicy(c.policy), revisionLimits = c.revisionLimits ?? {}, initial = parseRevisionHistory(c.history, revisionLimits)
  if (initial.ownerNamespace !== policy.ownerNamespace || initial.digest !== c.expectedHistoryDigest || inspectRevisionHistory(initial, revisionLimits).integrity !== "READY") fail("INITIAL_RETENTION_HISTORY_MISMATCH")
  if (initial.epoch > 1 && c.anchorDigest === undefined) fail("CURRENT_EPOCH_ANCHOR_REQUIRED")
  if (typeof ports.readArchive !== "function" || typeof ports.signCheckpoint !== "function") fail("OWNER_ARCHIVE_AND_SIGNER_REQUIRED")
  const readArchive = ports.readArchive, signCheckpoint = ports.signCheckpoint, mono = ports.monotonicNow ?? (() => performance.now()), wall = ports.wallNow ?? Date.now
  let lastMono = -1, full: RevisionHistory | null = initial, checkpoint: RevisionCheckpoint | null = null, currentDigest = initial.digest, epoch = initial.epoch,
    anchor = c.anchorDigest ?? contractDigest({ schema: "usl-revision-epoch-root/v1", ownerNamespace: policy.ownerNamespace, policyDigest: policy.digest, epoch: initial.epoch, historyDigest: initial.digest }),
    generation = 0, issuedChallenges = 0, issuedPlans = 0, reads = 0, retainedBytes = 0, closed = false, busy = false
  const clock = () => { const now = mono(); if (!Number.isFinite(now) || !Number.isSafeInteger(Math.floor(now)) || now < 0 || now < lastMono) fail("MONOTONIC_CLOCK_REGRESSION"); lastMono = now; return now }
  const wallTime = () => milliseconds.parse(wall())
  let retired = new Map<string, number>()
  const activeSignals = new Set<AbortController>()
  type Peer = { handle: RevisionPeerContext; authenticated: boolean; revoked: boolean }
  type Challenge = { body: RevisionPeerChallenge; peer: Peer; issued: number; expires: number }
  type Ack = { envelope: RevisionPeerAcknowledgement; peer: Peer; issued: number; expires: number }
  const peerHandles = new WeakMap<object, Peer>(), peers = new Map<string, Peer>(), challenges = new Map<string, Challenge>(), acknowledgements = new Map<string, Ack>()
  type Plan = { handle: PreparedRevisionCompaction; requestDigest: string; basis: RevisionHistory | null; body: z.infer<typeof checkpointBody> | null;
    generation: number; expires: number; capturedAcks: Map<string, Ack>; attempts: number; cost: number; status: "PREPARED" | "COMMITTED" | "CANCELLED";
    receipt: { checkpointDigest: string; epoch: number; historyDigest: string } | null }
  const planHandles = new WeakMap<object, Plan>(), plans = new Map<string, Plan>()
  const descriptor = () => freezeContract({ ownerNamespace: policy.ownerNamespace, policyDigest: policy.digest, epoch, anchorDigest: anchor, historyDigest: currentDigest,
    storage: "CONTROLLER_MEMORY_ONLY" as const, durability: "OWNER_CHECKPOINT_PERSISTENCE_REQUIRED" as const, authority: "NOT_GRANTED" as const })
  const checkOpen = () => { if (closed) fail("RETENTION_CONTROLLER_CLOSED") }
  const retirementFor = (history: RevisionHistory, now: number) => {
    const analysis = inspectRevisionHistory(history, revisionLimits)
    if (analysis.integrity !== "READY") return new Map<string, number>()
    const next = new Map(retired)
    const heads = new Set(analysis.resources.flatMap(r => r.frontier.map(p => p.digest))), protectedPayloads = new Set(history.revisions.filter(r => heads.has(r.digest)).flatMap(r => r.representations.map(p => p.byteDigest)))
    for (const p of history.payloads) { if (protectedPayloads.has(p.digest)) next.delete(p.digest); else if (!next.has(p.digest)) next.set(p.digest, now) }
    return next
  }
  retired = retirementFor(initial, clock())
  const peer = (handle: RevisionPeerContext, authenticated = false) => {
    checkOpen(); const value = peerHandles.get(handle)
    if (!value || value.revoked || (value.authenticated && peers.get(handle.peerId) !== value)) fail("PEER_CONTEXT_REQUIRED")
    if (handle.epoch !== epoch || handle.anchorDigest !== anchor) fail("PEER_REJOIN_REQUIRED")
    if (authenticated && !value.authenticated) fail("PEER_NOT_ACKNOWLEDGED")
    return value
  }
  const issueChallenge = (value: Peer, now: number) => {
    const handle = value.handle
    for (const [id, pending] of challenges) if (now >= pending.expires) challenges.delete(id)
    if (issuedChallenges >= policy.maxChallenges || challenges.size >= policy.maxPendingChallenges) fail("CHALLENGE_BUDGET_EXCEEDED")
    const body = freezeContract({ schema: "usl-revision-peer-challenge/v1" as const, id: `urn:usl:peer-challenge:${randomUUID()}:${issuedChallenges + 1}`, ownerNamespace: policy.ownerNamespace,
      policyDigest: policy.digest, peerId: handle.peerId, keyId: policy.peers.find(p => p.id === handle.peerId)!.key.id, incarnation: handle.incarnation,
      kind: value.authenticated ? "ACK" as const : "JOIN" as const, epoch, anchorDigest: anchor, historyDigest: currentDigest,
      issuedAtWallMs: wallTime(), ttlMs: policy.ackTtlMs, acknowledgement: "RECEIVED_HISTORY_ASSERTION_NOT_DURABILITY_PROOF" as const })
    issuedChallenges++; challenges.set(body.id, { body, peer: value, issued: now, expires: now + policy.ackTtlMs }); return body
  }
  const challenge = (handle: RevisionPeerContext) => issueChallenge(peer(handle), clock())
  const openPeer = (peerId: string) => {
    checkOpen(); id.parse(peerId); if (!policy.peers.some(p => p.id === peerId)) fail("PEER_NOT_REGISTERED")
    const handle = freezeContract({ peerId, incarnation: `urn:usl:peer-incarnation:${randomUUID()}:${issuedChallenges + 1}`, epoch, anchorDigest: anchor, limitation: "OWNER_CHANNEL_CONTEXT_NOT_PORTABLE_CREDENTIAL" as const })
    const value = { handle, authenticated: false, revoked: false }, prepared = issueChallenge(value, clock())
    // A challenge is not authentication. Keep an existing joined context live
    // until this replacement proves possession of the registered peer key.
    peerHandles.set(handle, value)
    return freezeContract({ handle, challenge: prepared })
  }
  const acknowledge = (handle: RevisionPeerContext, input: unknown) => {
    const value = peer(handle), now = clock(), envelope = acknowledgementSchema.parse(contractSnapshot(input)), c = envelope.challenge, pending = challenges.get(c.id)
    if (c.epoch !== epoch || c.anchorDigest !== anchor || c.historyDigest !== currentDigest || c.incarnation !== handle.incarnation) fail("ACK_TARGET_CHANGED")
    const prior = acknowledgements.get(handle.peerId)
    if (prior?.envelope.challenge.id === c.id && prior.peer === value && contractDigest(prior.envelope) === contractDigest(envelope)) {
      if (now >= prior.expires) fail("ACK_EXPIRED")
      return freezeContract({ status: "ACK_REPLAYED" as const, current: descriptor() })
    }
    if (!pending || pending.peer !== value || contractDigest(pending.body) !== contractDigest(c)) fail("ACK_CHALLENGE_MISMATCH")
    if (now >= pending.expires) fail("ACK_EXPIRED")
    verifyAck(envelope, policy)
    const previous = peers.get(handle.peerId); if (previous && previous !== value) { previous.revoked = true; previous.authenticated = false }
    value.authenticated = true; peers.set(handle.peerId, value)
    acknowledgements.set(handle.peerId, { envelope: freezeContract(envelope), peer: value, issued: pending.issued, expires: pending.expires })
    challenges.delete(c.id)
    return freezeContract({ status: "ACK_RECORDED" as const, current: descriptor(), authenticity: "REGISTERED_KEY_SIGNATURE_ONLY" as const })
  }
  const currentAcks = (now: number) => {
    const rows: Ack[] = []
    if (policy.membership !== "CLOSED") fail("UNKNOWN_PEER_MEMBERSHIP")
    for (const p of policy.peers) {
      const ack = acknowledgements.get(p.id)
      if (!ack || ack.peer.revoked || !ack.peer.authenticated || peers.get(p.id) !== ack.peer || ack.envelope.challenge.historyDigest !== currentDigest ||
          ack.envelope.challenge.epoch !== epoch || ack.envelope.challenge.anchorDigest !== anchor) fail("CURRENT_PEER_ACK_REQUIRED")
      if (now >= ack.expires) fail("ACK_EXPIRED")
      rows.push(ack)
    }
    return rows
  }
  const planError = (p: Plan, now: number) => {
    if (p.status === "CANCELLED") fail("COMPACTION_CANCELLED")
    if (p.generation !== generation || !p.body || p.body.basisHistoryDigest !== currentDigest || p.body.fromEpoch !== epoch || p.body.previousAnchor !== anchor) fail("COMPACTION_BASIS_CHANGED")
    if (now >= p.expires) fail("COMPACTION_ACK_WINDOW_EXPIRED")
    const current = currentAcks(now)
    if (current.some(a => p.capturedAcks.get(a.envelope.challenge.peerId) !== a)) fail("COMPACTION_ACK_CHANGED")
  }
  const prepareCompaction = (input: unknown) => {
    checkOpen(); const r = z.strictObject({ operationId: id, expectedHistoryDigest: hash }).parse(contractSnapshot(input)), requestDigest = contractDigest(r), known = plans.get(r.operationId)
    if (known) {
      if (known.requestDigest !== requestDigest) fail("COMPACTION_RETRY_CHANGED")
      if (known.status === "COMMITTED") return freezeContract({ status: "REPLAYED" as const, prepared: known.handle, receipt: known.receipt, current: descriptor() })
      planError(known, clock())
      const selected = new Set(known.body!.archive.payloads.map(p => p.digest))
      const bytes = Buffer.from(JSON.stringify({ schema: "usl-revision-payload-archive/v1", ownerNamespace: policy.ownerNamespace, payloads: known.basis!.payloads.filter(p => selected.has(p.digest)) }) + "\n")
      if (sha(bytes) !== known.body!.archive.byteDigest) fail("PREPARED_ARCHIVE_CHANGED")
      return { status: "PREPARED" as const, prepared: known.handle, archiveBytes: Uint8Array.from(bytes), current: descriptor() }
    }
    if (r.expectedHistoryDigest !== currentDigest) fail("COMPACTION_HISTORY_PIN_MISMATCH")
    if (!full) return freezeContract({ status: "NOTHING_TO_COMPACT" as const, current: descriptor() })
    if (inspectRevisionHistory(full, revisionLimits).integrity !== "READY") fail("HISTORY_INTEGRITY_HOLD")
    const now = clock(), acks = currentAcks(now)
    const candidates = full.payloads.filter(p => retired.has(p.digest) && now - retired.get(p.digest)! >= policy.minRetentionMs)
    if (!candidates.length || candidates.reduce((n, p) => n + p.bytes, 0) < policy.minReclaimBytes) fail("RETENTION_OR_RECLAIM_NOT_MET")
    const selected = new Set(candidates.map(p => p.digest)), archive = { schema: "usl-revision-payload-archive/v1", ownerNamespace: policy.ownerNamespace, payloads: candidates }
    const archiveBytes = Buffer.from(JSON.stringify(archive) + "\n")
    if (archiveBytes.length > META || epoch + 1 >= Number.MAX_SAFE_INTEGER) fail("CHECKPOINT_BUDGET_EXCEEDED")
    const hydrated = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: full.ownerNamespace, epoch: epoch + 1, revisions: full.revisions, payloads: full.payloads }, revisionLimits)
    const body = checkpointBody.parse({ schema: "usl-revision-checkpoint/v1", ownerNamespace: policy.ownerNamespace, policyDigest: policy.digest, operationId: r.operationId,
      fromEpoch: epoch, toEpoch: epoch + 1, previousAnchor: anchor, basisHistoryDigest: full.digest, hydratedHistoryDigest: hydrated.digest,
      revisions: full.revisions, activePayloads: full.payloads.filter(p => !selected.has(p.digest)), archive: { byteDigest: sha(archiveBytes), bytes: archiveBytes.length,
        payloads: candidates.map(p => ({ digest: p.digest, bytes: p.bytes })) }, retention: { minimumMs: policy.minRetentionMs,
        observations: candidates.map(p => ({ payloadDigest: p.digest, inactiveForMs: Math.floor(now - retired.get(p.digest)!) })), clockBasis: "OWNER_MONOTONIC_OBSERVATION" },
      acknowledgements: acks.map(a => ({ envelope: a.envelope, ageAtValidationMs: Math.floor(now - a.issued) })), validatedAtWallMs: wallTime(),
      preservation: "ALL_HEADERS_TOMBSTONES_AND_OPERATIONS_RETAINED", archiveVerification: "EXACT_READBACK_REQUIRED_BEFORE_SIGNING", activation: "IN_MEMORY_ONLY_NOT_DURABLE_OWNER_CAS" })
    contractSnapshot(body, META)
    const cost = Buffer.byteLength(JSON.stringify(body)) + Buffer.byteLength(JSON.stringify(full))
    if (issuedPlans >= policy.maxPlans || retainedBytes + cost > policy.maxPendingBytes) fail("COMPACTION_PLAN_BUDGET_EXCEEDED")
    const handle = freezeContract({ operationId: r.operationId, basisHistoryDigest: full.digest, archiveByteDigest: body.archive.byteDigest, payloadCount: candidates.length, limitation: "PROCESS_LOCAL_COMPACTION_PLAN" as const })
    const plan: Plan = { handle, requestDigest, basis: full, body: freezeContract(body), generation, expires: Math.min(...acks.map(a => a.expires), now + policy.ackTtlMs),
      capturedAcks: new Map(acks.map(a => [a.envelope.challenge.peerId, a])), attempts: 0, cost, status: "PREPARED", receipt: null }
    issuedPlans++; retainedBytes += cost; plans.set(r.operationId, plan); planHandles.set(handle, plan)
    return { status: "PREPARED" as const, prepared: handle, archiveBytes: Uint8Array.from(archiveBytes), current: descriptor() }
  }
  const bounded = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController(); activeSignals.add(controller)
    const stopped = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new RevisionRetentionError(closed ? "RETENTION_CONTROLLER_CLOSED" : "ARCHIVE_DEADLINE")), { once: true }))
    const timeout = setTimeout(() => controller.abort(), policy.archiveTimeoutMs)
    try { return await Promise.race([work(controller.signal), stopped]) } finally { clearTimeout(timeout); controller.abort(); activeSignals.delete(controller) }
  }
  const fetchArchive = async (byteDigest: string, bytes: number, signal: AbortSignal) => {
    signal.throwIfAborted(); checkOpen(); if (++reads > policy.maxArchiveReads) fail("ARCHIVE_READ_BUDGET_EXCEEDED")
    const raw = await readArchive(freezeContract({ ownerNamespace: policy.ownerNamespace, policyDigest: policy.digest, byteDigest, maxBytes: bytes }), signal)
    signal.throwIfAborted(); checkOpen()
    if (!(raw instanceof Uint8Array) || raw.byteLength !== bytes || raw.byteLength > META) fail("ARCHIVE_COPY_UNAVAILABLE")
    const copy = Buffer.from(raw); if (sha(copy) !== byteDigest) fail("ARCHIVE_READBACK_MISMATCH"); return copy
  }
  const commitCompaction = async (handle: PreparedRevisionCompaction) => {
    checkOpen(); const p = planHandles.get(handle)
    if (!p) fail("COMPACTION_HANDLE_REQUIRED")
    if (p.status === "COMMITTED") return freezeContract({ status: "REPLAYED" as const, receipt: p.receipt, current: descriptor() })
    if (busy) fail("COMPACTION_IN_PROGRESS")
    planError(p, clock()); if (++p.attempts > policy.maxArchiveAttempts) fail("ARCHIVE_ATTEMPT_BUDGET_EXCEEDED")
    busy = true
    try {
      return await bounded(async signal => {
        const body = p.body!, archive = await fetchArchive(body.archive.byteDigest, body.archive.bytes, signal)
        planError(p, clock()); signal.throwIfAborted()
        const signature = await signCheckpoint(Uint8Array.from(signedMessage("USL_REVISION_CHECKPOINT_V1", body)), signal)
        signal.throwIfAborted(); checkOpen(); planError(p, clock())
        if (!(signature instanceof Uint8Array) || signature.byteLength !== 64) fail("OWNER_SIGNATURE_INVALID")
        const signed = { ...body, ownerSignatureBase64: Buffer.from(signature).toString("base64") }, candidate = { ...signed, digest: contractDigest(signed) }
        const verified = verifyRevisionCheckpoint(candidate, policy, candidate.digest)
        hydrateRevisionCheckpoint(verified, archive, { policy, expectedCheckpointDigest: verified.digest }, revisionLimits)
        signal.throwIfAborted(); planError(p, clock())
        checkpoint = verified; full = null; epoch = verified.toEpoch; anchor = verified.digest; currentDigest = verified.hydratedHistoryDigest; generation++
        acknowledgements.clear(); challenges.clear(); for (const value of peers.values()) value.authenticated = false
        p.status = "COMMITTED"; p.receipt = { checkpointDigest: verified.digest, epoch, historyDigest: currentDigest }; p.body = null; p.basis = null; retainedBytes -= p.cost; p.cost = 0
        return freezeContract({ status: "COMPACTED" as const, checkpoint: verified, receipt: p.receipt, current: descriptor(),
          reclaimedPayloadBytes: verified.archive.payloads.reduce((n, p) => n + p.bytes, 0), preservation: "ARCHIVE_READBACK_VERIFIED" as const,
          physicalDeletion: "NOT_PERFORMED" as const, ownerCas: "NOT_PERFORMED" as const })
      })
    } catch (error) {
      return freezeContract({ status: "HOLD" as const, reason: error instanceof RevisionRetentionError ? error.code : "OWNER_ARCHIVE_OR_SIGNER_ERROR",
        current: descriptor(), sourceHistoryRetained: true as const, attempts: p.attempts })
    } finally { busy = false }
  }
  const install = (next: RevisionHistory) => {
    const prior = full?.revisions ?? checkpoint!.revisions as readonly RevisionRecord[], known = new Set(prior.map(r => r.digest))
    if (next.ownerNamespace !== policy.ownerNamespace || next.epoch !== epoch) fail("UPDATE_OWNER_EPOCH_MISMATCH")
    if (prior.some(r => !next.revisions.some(n => n.id === r.id && n.digest === r.digest))) fail("HISTORY_REWRITE_FORBIDDEN")
    if (next.revisions.some(r => !known.has(r.digest) && r.epoch !== epoch)) fail("LATE_OLD_EPOCH_REVISION_REQUIRES_REVIEW")
    if (next.digest !== currentDigest) {
      const nextRetired = retirementFor(next, clock())
      full = next; currentDigest = next.digest; generation++; retired = nextRetired
    }
  }
  const adoptHistory = (input: unknown, expectedCurrentDigest: string, expectedNextDigest: string) => {
    checkOpen(); if (hash.parse(expectedCurrentDigest) !== currentDigest) fail("OWNER_HISTORY_CHANGED")
    const next = parseRevisionHistory(input, revisionLimits); if (next.digest !== hash.parse(expectedNextDigest)) fail("UPDATE_HISTORY_PIN_MISMATCH")
    install(next); return descriptor()
  }
  const importPeerHistory = async (handle: RevisionPeerContext, input: unknown, expectedDigest: string) => {
    peer(handle, true); const next = parseRevisionHistory(input, revisionLimits)
    if (next.digest !== hash.parse(expectedDigest) || next.ownerNamespace !== policy.ownerNamespace) fail("PEER_HISTORY_PIN_MISMATCH")
    if (next.epoch !== epoch) fail("PEER_REJOIN_REQUIRED")
    const capturedGeneration = generation, capturedDigest = currentDigest
    return bounded(async signal => {
      const current = full ?? hydrateRevisionCheckpoint(checkpoint!, await fetchArchive(checkpoint!.archive.byteDigest, checkpoint!.archive.bytes, signal), { policy, expectedCheckpointDigest: checkpoint!.digest }, revisionLimits).history
      signal.throwIfAborted(); peer(handle, true)
      if (generation !== capturedGeneration || currentDigest !== capturedDigest) fail("OWNER_HISTORY_CHANGED")
      const known = new Set(current.revisions.map(r => r.digest))
      if (next.revisions.some(r => !known.has(r.digest) && r.epoch !== epoch)) fail("LATE_OLD_EPOCH_REVISION_REQUIRES_REVIEW")
      const combined = combineRevisionHistories(current, next, { allowedOwnerNamespace: policy.ownerNamespace, expectedLeftDigest: current.digest, expectedRightDigest: next.digest }, revisionLimits)
      signal.throwIfAborted(); peer(handle, true); if (generation !== capturedGeneration) fail("OWNER_HISTORY_CHANGED")
      install(combined.history)
      return freezeContract({ status: combined.addedRevisions ? "IMPORTED" as const : "REPLAYED" as const, current: descriptor(), analysis: combined.analysis,
        addedRevisions: combined.addedRevisions, peerKeyAuthentication: "ACKNOWLEDGED_OWNER_CHANNEL_ONLY" as const, revisionActorAuthentication: "NOT_PERFORMED" as const })
    })
  }
  const discardPlan = (handle: PreparedRevisionCompaction) => {
    checkOpen(); const p = planHandles.get(handle); if (!p) fail("COMPACTION_HANDLE_REQUIRED")
    if (busy || p.status === "COMMITTED") fail("COMPACTION_CANNOT_BE_DISCARDED")
    p.status = "CANCELLED"; p.basis = null; p.body = null; retainedBytes -= p.cost; p.cost = 0
  }
  return Object.freeze({ policy, descriptor, openPeer, beginRejoin: openPeer, challenge, acknowledge, prepareCompaction, commitCompaction, discardPlan,
    adoptHistory, importPeerHistory,
    snapshot: () => freezeContract({ current: descriptor(), history: full, checkpoint, checkpointRole: "LAST_EPOCH_ANCHOR_NOT_ALWAYS_CURRENT_HISTORY" as const, retiredPayloadCount: retired.size }),
    revokePeer: (handle: RevisionPeerContext) => { const p = peerHandles.get(handle); if (!p) fail("PEER_CONTEXT_REQUIRED"); p.revoked = true; if (acknowledgements.get(handle.peerId)?.peer === p) acknowledgements.delete(handle.peerId) },
    close: () => { closed = true; for (const controller of activeSignals) controller.abort(); for (const p of peers.values()) p.revoked = true } })
}
