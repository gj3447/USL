import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto"
import { setImmediate as tick } from "node:timers/promises"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { createRevisionConsumer, createRevisionHistory, createRevisionPayload, inspectRevisionHistory, readRevisionRepresentation, sealRevision, type RevisionHistory, type RevisionRecord } from "../src/addons/revision-merge.js"
import { createRevisionRetentionController, createRevisionRetentionPolicy, hydrateRevisionCheckpoint, revisionPeerAcknowledgementMessage, verifyRevisionCheckpoint,
  type RevisionCheckpoint, type RevisionPeerChallenge, type RevisionRetentionPorts } from "../src/addons/revision-retention.js"

const owner = "urn:test:retention-owner", role = "body", mediaType = "text/plain"
const hash = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const reference = (r: RevisionRecord) => ({ id: r.id, digest: r.digest })
function keys(id: string) {
  const pair = generateKeyPairSync("ed25519")
  return { privateKey: pair.privateKey, public: { id: `urn:key:${id}`, spkiBase64: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64") } }
}
const authorCommand = (store: ReturnType<typeof createRevisionConsumer>, op: string, parent: RevisionRecord | null, value: string, kind: "CONTENT" | "TOMBSTONE" = "CONTENT") => ({
  schema: "usl-revision-author/v1", operationId: `urn:operation:${op}`, expectedHistoryDigest: store.snapshot().digest,
  nativeId: "note", parents: parent ? [reference(parent)] : [], kind, content: kind === "CONTENT" ? [{ role, mediaType, payload: createRevisionPayload(Buffer.from(value)) }] : [],
  sources: [`urn:source:${op}`], declaredAt: "1900-01-01T00:00:00Z" })
function historyFixture(withdraw = true) {
  const store = createRevisionConsumer({ ownerNamespace: owner }), writer = store.issueWriter({ actorId: "urn:actor:original", writerId: "urn:writer:original", resources: ["note"], policies: [], allowWithdraw: true })
  const first = store.author(writer, authorCommand(store, "first", null, "old bytes")), second = store.author(writer, authorCommand(store, "second", first.revision, "current bytes"))
  const last = withdraw ? store.author(writer, authorCommand(store, "delete", second.revision, "", "TOMBSTONE")) : second
  return { store, writer, first, second, last, history: last.history }
}
function fixture(options: { withdraw?: boolean; policy?: Record<string, unknown>; ports?: Partial<RevisionRetentionPorts> } = {}) {
  const history = historyFixture(options.withdraw ?? true), signing = keys("owner"), a = keys("a"), b = keys("b")
  const policy = createRevisionRetentionPolicy({ schema: "usl-revision-retention-policy/v1", id: "urn:policy:retention", version: 1, ownerNamespace: owner,
    membership: "CLOSED", replicationScope: "WHOLE_OWNER_HISTORY", ownerKey: signing.public,
    peers: [{ id: "urn:peer:a", key: a.public }, { id: "urn:peer:b", key: b.public }], minRetentionMs: 100, ackTtlMs: 1000, ...options.policy })
  const archives = new Map<string, Uint8Array>(), time = { mono: 0, wall: 1_000_000 }, counts = { reads: 0, signs: 0 }
  const controller = createRevisionRetentionController({ policy, history: history.history, expectedHistoryDigest: history.history.digest }, {
    monotonicNow: () => time.mono, wallNow: () => time.wall,
    readArchive: async request => { counts.reads++; assert.equal(request.ownerNamespace, owner); assert.equal(request.policyDigest, policy.digest); return archives.get(request.byteDigest) ?? null },
    signCheckpoint: async message => { counts.signs++; return sign(null, message, signing.privateKey) }, ...options.ports,
  })
  const signAck = (challenge: RevisionPeerChallenge, privateKey?: KeyObject) => ({ challenge,
    signatureBase64: sign(null, revisionPeerAcknowledgementMessage(challenge), privateKey ?? (challenge.peerId === "urn:peer:a" ? a.privateKey : b.privateKey)).toString("base64") })
  const join = (peerId: string) => { const opened = controller.openPeer(peerId); controller.acknowledge(opened.handle, signAck(opened.challenge)); return opened }
  const ackBoth = () => ({ a: join("urn:peer:a"), b: join("urn:peer:b") })
  const prepare = (operation = "compact") => {
    const result = controller.prepareCompaction({ operationId: `urn:operation:${operation}`, expectedHistoryDigest: controller.descriptor().historyDigest })
    if (result.status !== "PREPARED" || !result.archiveBytes) throw new Error("missing prepared compaction")
    archives.set(result.prepared.archiveByteDigest, result.archiveBytes)
    return result
  }
  const compact = async () => { ackBoth(); time.mono = 100; const prepared = prepare(), result = await controller.commitCompaction(prepared.prepared); if (result.status !== "COMPACTED") throw new Error(JSON.stringify(result)); return { prepared, result } }
  return { ...history, controller, policy, time, archives, counts, a, b, signing, signAck, join, ackBoth, prepare, compact }
}
function resign(p: RevisionCheckpoint, key: KeyObject, mutate: (body: any) => void): RevisionCheckpoint {
  const { digest: _, ownerSignatureBase64: __, ...body } = structuredClone(p); mutate(body)
  const ownerSignatureBase64 = sign(null, Buffer.from("USL_REVISION_CHECKPOINT_V1\n" + contractDigest(body)), key).toString("base64")
  const signed = { ...body, ownerSignatureBase64 }; return { ...signed, digest: contractDigest(signed) }
}
const hydrate = (fx: ReturnType<typeof fixture>, p: RevisionCheckpoint) => hydrateRevisionCheckpoint(p, fx.archives.get(p.archive.byteDigest)!, { policy: fx.policy, expectedCheckpointDigest: p.digest })

test("CP13: all signed peer acks, owner retention and exact archive read-back permit payload GC with all headers retained", async () => {
  const fx = fixture(), { prepared, result } = await fx.compact(), p = result.checkpoint
  assert.equal(p.toEpoch, 2); assert.equal(p.revisions.length, fx.history.revisions.length)
  assert.equal(p.activePayloads.length, 0); assert.equal(p.archive.payloads.length, 2)
  assert.equal(fx.controller.snapshot().history, null)
  assert.equal(fx.controller.descriptor().anchorDigest, p.digest)
  assert.equal(result.physicalDeletion, "NOT_PERFORMED"); assert.equal(result.ownerCas, "NOT_PERFORMED")
  const restored = hydrate(fx, p)
  assert.equal(restored.history.digest, p.hydratedHistoryDigest)
  assert.equal(inspectRevisionHistory(restored.history).resources[0]?.state, "WITHDRAWN")
  const first = restored.history.revisions.find(r => r.id === fx.first.revision.id)!, representation = first.representations[0]!
  assert.equal(new TextDecoder().decode(readRevisionRepresentation(restored.history, { revision: reference(first), representationId: representation.id, expectedByteDigest: representation.byteDigest }).bytes), "old bytes")
  assert.equal((await fx.controller.commitCompaction(prepared.prepared)).status, "REPLAYED")
  assert.deepEqual(fx.counts, { reads: 1, signs: 1 })
})

test("CP13: missing/revoked peers and an open membership scope keep all bytes", () => {
  const fx = fixture(); fx.join("urn:peer:a"); fx.time.mono = 100
  assert.throws(() => fx.prepare(), /CURRENT_PEER_ACK_REQUIRED/u)
  assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest)
  const b = fx.join("urn:peer:b"); fx.controller.revokePeer(b.handle)
  assert.throws(() => fx.prepare(), /CURRENT_PEER_ACK_REQUIRED/u)
  const open = fixture({ policy: { membership: "OPEN" } }); open.ackBoth(); open.time.mono = 100
  assert.throws(() => open.prepare(), /UNKNOWN_PEER_MEMBERSHIP/u)
  assert.deepEqual(open.counts, { reads: 0, signs: 0 })
})

test("CP13: an unrelated key, changed challenge, copied peer context and unregistered peer cannot forge an ack", () => {
  const fx = fixture(), a = fx.controller.openPeer("urn:peer:a")
  assert.throws(() => fx.controller.acknowledge(a.handle, fx.signAck(a.challenge, fx.b.privateKey)), /ACK_SIGNATURE_INVALID/u)
  const changed = { ...a.challenge, historyDigest: `sha256:${"0".repeat(64)}` }
  assert.throws(() => fx.controller.acknowledge(a.handle, fx.signAck(changed)), /ACK_TARGET_CHANGED|ACK_CHALLENGE/u)
  assert.throws(() => fx.controller.acknowledge(structuredClone(a.handle), fx.signAck(a.challenge)), /PEER_CONTEXT_REQUIRED/u)
  assert.throws(() => fx.controller.openPeer("urn:peer:unknown"), /PEER_NOT_REGISTERED/u)
  assert.equal(fx.controller.acknowledge(a.handle, fx.signAck(a.challenge)).status, "ACK_RECORDED")
})

test("CP13: ack replay does not refresh expiry and an old handle cannot invalidate a replacement session", () => {
  const fx = fixture(), old = fx.join("urn:peer:a"), envelope = fx.signAck(old.challenge)
  fx.time.mono = 500; assert.equal(fx.controller.acknowledge(old.handle, envelope).status, "ACK_REPLAYED")
  fx.time.mono = 1000; assert.throws(() => fx.controller.acknowledge(old.handle, envelope), /ACK_EXPIRED/u)
  const current = fx.join("urn:peer:a"); fx.join("urn:peer:b"); fx.controller.revokePeer(old.handle)
  assert.equal(fx.controller.acknowledge(current.handle, fx.signAck(current.challenge)).status, "ACK_REPLAYED")
  assert.equal(fx.prepare().status, "PREPARED")
})

test("CP13: retirement uses monotonic owner observation, not a source timestamp or wall clock jump", () => {
  const fx = fixture(); fx.ackBoth(); fx.time.wall = 8_000_000_000_000; fx.time.mono = 99
  assert.throws(() => fx.prepare(), /RETENTION_OR_RECLAIM_NOT_MET/u)
  fx.time.wall = 1; fx.time.mono = 100
  assert.equal(fx.prepare().status, "PREPARED")
  fx.time.mono = 99; assert.throws(() => fx.prepare("clock-back"), /MONOTONIC_CLOCK_REGRESSION/u)
})

test("CP13: the exact ack-window boundary expires a prepared operation without archive I/O", async () => {
  const fx = fixture(); fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  fx.time.mono = 1000
  await assert.rejects(fx.controller.commitCompaction(p.prepared), /COMPACTION_ACK_WINDOW_EXPIRED/u)
  assert.deepEqual(fx.counts, { reads: 0, signs: 0 }); assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest)
})

test("CP13: missing/corrupt archive read-back retains source; an explicit retry reuses the same bounded plan", async () => {
  const fx = fixture(); fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  fx.archives.delete(p.prepared.archiveByteDigest)
  assert.equal((await fx.controller.commitCompaction(p.prepared)).status, "HOLD")
  assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest); assert.equal(fx.counts.signs, 0)
  const repeated = fx.prepare(); assert.equal(repeated.prepared, p.prepared)
  assert.deepEqual(repeated.archiveBytes, p.archiveBytes)
  const corrupt = Uint8Array.from(p.archiveBytes); corrupt[0] = corrupt[0]! ^ 1; fx.archives.set(p.prepared.archiveByteDigest, corrupt)
  const held = await fx.controller.commitCompaction(p.prepared)
  assert.equal(held.status, "HOLD"); if (held.status === "HOLD") assert.equal(held.reason, "ARCHIVE_READBACK_MISMATCH")
  fx.archives.set(p.prepared.archiveByteDigest, p.archiveBytes)
  assert.equal((await fx.controller.commitCompaction(p.prepared)).status, "COMPACTED")
  assert.deepEqual(fx.counts, { reads: 3, signs: 1 })
})

test("CP13: attempt, challenge and plan budgets survive retries and discarded plans", async () => {
  const fx = fixture({ policy: { maxArchiveAttempts: 1, maxPlans: 1 } }); fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  fx.archives.clear(); assert.equal((await fx.controller.commitCompaction(p.prepared)).status, "HOLD")
  fx.archives.set(p.prepared.archiveByteDigest, p.archiveBytes)
  await assert.rejects(fx.controller.commitCompaction(p.prepared), /ARCHIVE_ATTEMPT_BUDGET_EXCEEDED/u)
  fx.controller.discardPlan(p.prepared); assert.throws(() => fx.prepare("different"), /COMPACTION_PLAN_BUDGET_EXCEEDED/u)
  assert.throws(() => fx.prepare(), /COMPACTION_CANCELLED/u)
  const limited = fixture({ policy: { maxChallenges: 2 } }); const peers = limited.ackBoth()
  assert.throws(() => limited.controller.challenge(peers.a.handle), /CHALLENGE_BUDGET_EXCEEDED/u)
  assert.equal(limited.controller.acknowledge(peers.a.handle, limited.signAck(peers.a.challenge)).status, "ACK_REPLAYED")
})

test("CP13: acknowledged challenges release pending slots, but failed reopen cannot revoke the valid session", () => {
  const fx = fixture({ policy: { maxPendingChallenges: 1, maxChallenges: 2 } }), a = fx.join("urn:peer:a")
  fx.join("urn:peer:b")
  assert.throws(() => fx.controller.openPeer("urn:peer:a"), /CHALLENGE_BUDGET_EXCEEDED/u)
  assert.equal(fx.controller.acknowledge(a.handle, fx.signAck(a.challenge)).status, "ACK_REPLAYED")
  fx.time.mono = 100; assert.equal(fx.prepare().status, "PREPARED")
})

test("CP13: an unauthenticated replacement cannot evict a live peer context or its acknowledgement", async () => {
  const fx = fixture(), joined = fx.ackBoth(), pending = fx.controller.openPeer("urn:peer:a")
  assert.throws(() => fx.controller.acknowledge(pending.handle, fx.signAck(pending.challenge, fx.b.privateKey)), /ACK_SIGNATURE_INVALID/u)
  assert.equal(fx.controller.acknowledge(joined.a.handle, fx.signAck(joined.a.challenge)).status, "ACK_REPLAYED")
  assert.equal((await fx.controller.importPeerHistory(joined.a.handle, fx.history, fx.history.digest)).status, "REPLAYED")
  fx.time.mono = 100; const plan = fx.prepare()
  fx.controller.acknowledge(pending.handle, fx.signAck(pending.challenge))
  await assert.rejects(fx.controller.importPeerHistory(joined.a.handle, fx.history, fx.history.digest), /PEER_CONTEXT_REQUIRED/u)
  await assert.rejects(fx.controller.commitCompaction(plan.prepared), /COMPACTION_ACK_CHANGED/u)
})

test("CP13: invalid owner signatures and copied plan handles never commit GC", async () => {
  const fx = fixture({ ports: { signCheckpoint: async () => new Uint8Array(64) } }); fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  await assert.rejects(fx.controller.commitCompaction(structuredClone(p.prepared)), /COMPACTION_HANDLE_REQUIRED/u)
  const result = await fx.controller.commitCompaction(p.prepared)
  assert.equal(result.status, "HOLD"); if (result.status === "HOLD") assert.equal(result.reason, "CHECKPOINT_SIGNATURE_INVALID")
  assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest)
})

test("CP13: concurrent owner changes during archive read cannot publish a stale checkpoint", async () => {
  let release: ((bytes: Uint8Array) => void) | undefined
  const fx = fixture({ withdraw: false, ports: { readArchive: async () => new Promise(resolve => { release = resolve }) } }); fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  const pending = fx.controller.commitCompaction(p.prepared); await tick()
  const update = fx.store.author(fx.writer, authorCommand(fx.store, "concurrent", fx.second.revision, "newer"))
  fx.controller.adoptHistory(update.history, fx.history.digest, update.history.digest)
  release!(p.archiveBytes); const result = await pending
  assert.equal(result.status, "HOLD"); if (result.status === "HOLD") assert.equal(result.reason, "COMPACTION_BASIS_CHANGED")
  assert.equal(fx.controller.descriptor().historyDigest, update.history.digest); assert.equal(fx.counts.signs, 0)
})

test("CP13: timeout and later callback completion cannot drop retained bytes or issue a late checkpoint", async () => {
  let release: ((bytes: Uint8Array) => void) | undefined
  const fx = fixture({ policy: { archiveTimeoutMs: 20 }, ports: { readArchive: async () => new Promise(resolve => { release = resolve }) } }); fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  const result = await fx.controller.commitCompaction(p.prepared)
  assert.equal(result.status, "HOLD"); if (result.status === "HOLD") assert.equal(result.reason, "ARCHIVE_DEADLINE")
  release!(p.archiveBytes); await tick()
  assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest); assert.equal(fx.counts.signs, 0)
})

test("CP13: a revoked peer or changed acknowledgement invalidates an in-flight compaction", async () => {
  let release: ((bytes: Uint8Array) => void) | undefined
  const fx = fixture({ ports: { readArchive: async () => new Promise(resolve => { release = resolve }) } }), peers = fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare()
  const pending = fx.controller.commitCompaction(p.prepared); await tick(); fx.controller.revokePeer(peers.a.handle); release!(p.archiveBytes)
  assert.equal((await pending).status, "HOLD"); assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest)
})

test("CP13: old peers and pre-deletion backups require explicit rejoin and never revive a withdrawn resource", async () => {
  const fx = fixture(), oldPeers = fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare(), done = await fx.controller.commitCompaction(p.prepared)
  if (done.status !== "COMPACTED") throw new Error(JSON.stringify(done))
  await assert.rejects(fx.controller.importPeerHistory(oldPeers.a.handle, fx.first.history, fx.first.history.digest), /PEER_REJOIN_REQUIRED/u)
  const rejoined = fx.controller.beginRejoin("urn:peer:a")
  assert.notEqual(rejoined.handle.incarnation, oldPeers.a.handle.incarnation)
  fx.controller.acknowledge(rejoined.handle, fx.signAck(rejoined.challenge))
  await assert.rejects(fx.controller.importPeerHistory(rejoined.handle, fx.first.history, fx.first.history.digest), /PEER_REJOIN_REQUIRED/u)
  const wrapped = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 2, revisions: fx.first.history.revisions, payloads: fx.first.history.payloads })
  const unchanged = await fx.controller.importPeerHistory(rejoined.handle, wrapped, wrapped.digest)
  assert.equal(unchanged.status, "REPLAYED"); assert.equal(unchanged.analysis.resources[0]?.state, "WITHDRAWN")
  assert.equal(fx.controller.snapshot().history, null)
})

test("CP13: an old offline update cannot be smuggled into a new epoch by changing only its envelope", async () => {
  const fx = fixture(), offline = createRevisionConsumer({ ownerNamespace: owner, initialHistory: fx.first.history, expectedHistoryDigest: fx.first.history.digest })
  const writer = offline.issueWriter({ actorId: "urn:actor:offline", writerId: "urn:writer:offline", resources: ["note"], policies: [], allowWithdraw: false })
  const update = offline.author(writer, authorCommand(offline, "offline", fx.first.revision, "offline change"))
  await fx.compact(); const rejoined = fx.controller.beginRejoin("urn:peer:a"); fx.controller.acknowledge(rejoined.handle, fx.signAck(rejoined.challenge))
  const forgedEpoch = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 2, revisions: update.history.revisions, payloads: update.history.payloads })
  const before = fx.controller.descriptor()
  await assert.rejects(fx.controller.importPeerHistory(rejoined.handle, forgedEpoch, forgedEpoch.digest), /LATE_OLD_EPOCH_REVISION_REQUIRES_REVIEW/u)
  assert.deepEqual(fx.controller.descriptor(), before)
})

test("CP13: restore-as-new makes a distinct identity/revision with lineage and retains the source archive", async () => {
  const fx = fixture(), { result } = await fx.compact(), current = hydrate(fx, result.checkpoint).history
  const restored = createRevisionConsumer({ ownerNamespace: owner, initialHistory: current, expectedHistoryDigest: current.digest })
  const writer = restored.issueWriter({ actorId: "urn:actor:restore", writerId: "urn:writer:restore", resources: ["note", "restored-note"], policies: [], allowWithdraw: false })
  const cmd = { schema: "usl-revision-restore-as-new/v1", operationId: "urn:operation:restore-as-new", expectedHistoryDigest: current.digest,
    newNativeId: "restored-note", sourceHistory: fx.first.history, expectedSourceHistoryDigest: fx.first.history.digest,
    sourceRevision: reference(fx.first.revision), selector: { role, mediaType }, sources: ["urn:source:owner-restore"], declaredAt: null }
  assert.throws(() => restored.restoreAsNew(writer, { ...cmd, newNativeId: "note" }), /UNUSED_ID/u)
  const written = restored.restoreAsNew(writer, cmd)
  assert.notEqual(written.revision.id, fx.first.revision.id)
  assert.equal(written.revision.resource.nativeId, "restored-note"); assert.equal(written.revision.epoch, 2)
  assert.deepEqual(written.revision.derivedFrom, [{ resource: fx.first.revision.resource, revision: reference(fx.first.revision) }])
  assert.equal(written.sourceArchive.digest, fx.first.history.digest)
  assert.equal(written.analysis.resources.find(r => r.resource.nativeId === "note")?.state, "WITHDRAWN")
  assert.equal(written.analysis.resources.find(r => r.resource.nativeId === "restored-note")?.state, "SINGLE_KNOWN_HEAD")
  assert.equal(restored.restoreAsNew(writer, cmd).status, "REPLAYED")
  fx.controller.adoptHistory(written.history, current.digest, written.history.digest)
  assert.equal(fx.controller.descriptor().epoch, 2)
})

test("CP13: live/conflict frontier bytes are protected and even an owner-signed illegal partition is rejected", async () => {
  const fx = fixture({ withdraw: false }), { result } = await fx.compact(), p = result.checkpoint
  assert.equal(p.archive.payloads.length, 1); assert.equal(p.activePayloads.length, 1)
  const allArchive = Buffer.from(JSON.stringify({ schema: "usl-revision-payload-archive/v1", ownerNamespace: owner, payloads: fx.history.payloads }) + "\n")
  const invalid = resign(p, fx.signing.privateKey, body => {
    body.activePayloads = []; body.archive = { byteDigest: hash(allArchive), bytes: allArchive.length, payloads: fx.history.payloads.map(x => ({ digest: x.digest, bytes: x.bytes })) }
    body.retention.observations = fx.history.payloads.map(x => ({ payloadDigest: x.digest, inactiveForMs: 100 }))
  })
  assert.throws(() => hydrateRevisionCheckpoint(invalid, allArchive, { policy: fx.policy, expectedCheckpointDigest: invalid.digest }), /FRONTIER_PAYLOAD_WAS_ARCHIVED/u)
})

test("CP13: checkpoint tampering, tombstone omission and archive corruption cannot pass independent pins", async () => {
  const fx = fixture(), { result } = await fx.compact(), p = result.checkpoint
  assert.throws(() => verifyRevisionCheckpoint({ ...p, toEpoch: 3 }, fx.policy, p.digest), /CHECKPOINT_PIN/u)
  const omitted = resign(p, fx.signing.privateKey, body => { body.revisions = body.revisions.filter((r: RevisionRecord) => r.kind !== "TOMBSTONE") })
  assert.throws(() => hydrate(fx, omitted), /CHECKPOINT_BASIS_MISMATCH/u)
  const wrong = Uint8Array.from(fx.archives.get(p.archive.byteDigest)!); wrong[0] = wrong[0]! ^ 1
  assert.throws(() => hydrateRevisionCheckpoint(p, wrong, { policy: fx.policy, expectedCheckpointDigest: p.digest }), /ARCHIVE_BYTE_DIGEST/u)
})

test("CP13: new-epoch writer incarnations cannot reuse an old incarnation or point causally into a future epoch", () => {
  const f = historyFixture(false), source = f.second.revision, { digest: _, ...body } = source
  const reused = sealRevision({ ...body, id: "urn:revision:reuse", operationId: "urn:operation:reuse", epoch: 2,
    actor: { ...body.actor, counter: body.actor.counter + 1 }, parents: [source.id], representations: body.representations.map(r => ({ ...r, id: r.id + ":new" })) })
  const combined = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 2, revisions: [...f.history.revisions, reused], payloads: f.history.payloads })
  assert.ok(inspectRevisionHistory(combined).issues.some(i => i.code === "ACTOR_INCARNATION_REBOUND"))
  const older = sealRevision({ ...body, id: "urn:revision:older", operationId: "urn:operation:older", parents: [reused.id],
    actor: { ...body.actor, incarnation: "urn:incarnation:other" }, representations: body.representations.map(r => ({ ...r, id: r.id + ":older" })) })
  const invalid = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 2, revisions: [...combined.revisions, older], payloads: combined.payloads })
  assert.ok(inspectRevisionHistory(invalid).issues.some(i => i.code === "EPOCH_CAUSAL_REGRESSION"))
})

test("CP13: distinct peer and owner keys are mandatory; key/peer lists do not grant portable authority", () => {
  const fx = fixture(), { digest: _, ...body } = fx.policy
  assert.throws(() => createRevisionRetentionPolicy({ ...body, peers: [...body.peers, body.peers[0]] }), /DUPLICATE_PEER/u)
  assert.throws(() => createRevisionRetentionPolicy({ ...body, ownerKey: { id: "urn:key:other", spkiBase64: fx.a.public.spkiBase64 } }), /SHARED_OWNER_OR_PEER_KEY/u)
  const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "der" }).toString("base64")
  assert.throws(() => createRevisionRetentionPolicy({ ...body, ownerKey: { ...body.ownerKey, spkiBase64: rsa } }), /ED25519_PUBLIC_KEY_REQUIRED/u)
})

test("CP13: a late valid owner signature after close cannot adopt a checkpoint", async () => {
  let release: ((bytes: Uint8Array) => void) | undefined, message: Uint8Array | undefined
  const fx = fixture({ ports: { signCheckpoint: async value => { message = value; return new Promise(resolve => { release = resolve }) } } })
  fx.ackBoth(); fx.time.mono = 100; const p = fx.prepare(), pending = fx.controller.commitCompaction(p.prepared)
  await tick(); fx.controller.close()
  const result = await pending
  assert.equal(result.status, "HOLD"); if (result.status === "HOLD") assert.equal(result.reason, "RETENTION_CONTROLLER_CLOSED")
  release!(sign(null, message!, fx.signing.privateKey)); await tick()
  assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest)
  assert.equal(fx.controller.snapshot().checkpoint, null)
})

test("CP13: successive epochs preserve tombstones and re-protect archived bytes that become a new live value", async () => {
  const fx = fixture(), first = await fx.compact(), hydrated = hydrate(fx, first.result.checkpoint).history
  const store = createRevisionConsumer({ ownerNamespace: owner, initialHistory: hydrated, expectedHistoryDigest: hydrated.digest })
  const writer = store.issueWriter({ actorId: "urn:actor:new", writerId: "urn:writer:new", resources: ["restored"], policies: [], allowWithdraw: false })
  const created = store.restoreAsNew(writer, { schema: "usl-revision-restore-as-new/v1", operationId: "urn:operation:new-identity",
    expectedHistoryDigest: hydrated.digest, newNativeId: "restored", sourceHistory: fx.first.history, expectedSourceHistoryDigest: fx.first.history.digest,
    sourceRevision: reference(fx.first.revision), selector: { role, mediaType }, sources: [], declaredAt: null })
  fx.controller.adoptHistory(created.history, hydrated.digest, created.history.digest)
  fx.ackBoth(); const next = fx.prepare("compact-again"), second = await fx.controller.commitCompaction(next.prepared)
  if (second.status !== "COMPACTED") throw new Error(JSON.stringify(second))
  assert.equal(second.checkpoint.toEpoch, 3)
  assert.equal(second.checkpoint.previousAnchor, first.result.checkpoint.digest)
  assert.equal(second.checkpoint.activePayloads.length, 1)
  assert.equal(second.checkpoint.archive.payloads.length, 1)
  assert.notEqual(second.checkpoint.archive.byteDigest, first.result.checkpoint.archive.byteDigest)
  const restored = hydrate(fx, second.checkpoint).history, analysis = inspectRevisionHistory(restored)
  assert.equal(analysis.resources.find(r => r.resource.nativeId === "note")?.state, "WITHDRAWN")
  assert.equal(analysis.resources.find(r => r.resource.nativeId === "restored")?.state, "SINGLE_KNOWN_HEAD")
  assert.equal(restored.revisions.length, fx.history.revisions.length + 1)
})

test("CP13: restored controllers require an independent epoch anchor and start new retention observations", async () => {
  const fx = fixture(), { result } = await fx.compact(), restored = hydrate(fx, result.checkpoint).history
  const ports = { monotonicNow: () => 0, wallNow: () => 9_000_000,
    readArchive: async (r: { byteDigest: string }) => fx.archives.get(r.byteDigest) ?? null,
    signCheckpoint: async (message: Uint8Array) => sign(null, message, fx.signing.privateKey) }
  assert.throws(() => createRevisionRetentionController({ policy: fx.policy, history: restored, expectedHistoryDigest: restored.digest }, ports), /CURRENT_EPOCH_ANCHOR_REQUIRED/u)
  const restarted = createRevisionRetentionController({ policy: fx.policy, history: restored, expectedHistoryDigest: restored.digest, anchorDigest: result.checkpoint.digest }, ports)
  for (const peer of ["urn:peer:a", "urn:peer:b"]) { const joined = restarted.openPeer(peer); restarted.acknowledge(joined.handle, fx.signAck(joined.challenge)) }
  assert.throws(() => restarted.prepareCompaction({ operationId: "urn:operation:restart-gc", expectedHistoryDigest: restored.digest }), /RETENTION_OR_RECLAIM_NOT_MET/u)
})

test("CP13: a new operation ID cannot reset the controller's cumulative archive-read budget", async () => {
  const fx = fixture({ policy: { maxArchiveReads: 1 } }); fx.ackBoth(); fx.time.mono = 100; const first = fx.prepare()
  fx.archives.clear(); assert.equal((await fx.controller.commitCompaction(first.prepared)).status, "HOLD")
  fx.controller.discardPlan(first.prepared)
  const second = fx.prepare("another-operation"), result = await fx.controller.commitCompaction(second.prepared)
  assert.equal(result.status, "HOLD"); if (result.status === "HOLD") assert.equal(result.reason, "ARCHIVE_READ_BUDGET_EXCEEDED")
  assert.equal(fx.counts.reads, 1); assert.equal(fx.controller.snapshot().history?.digest, fx.history.digest)
})

test("CP13: loss of an archive after GC fails closed instead of falling back to a pre-deletion backup", async () => {
  const fx = fixture(), { result } = await fx.compact(), joined = fx.controller.beginRejoin("urn:peer:a")
  fx.controller.acknowledge(joined.handle, fx.signAck(joined.challenge))
  const current = hydrate(fx, result.checkpoint).history
  fx.archives.clear()
  await assert.rejects(fx.controller.importPeerHistory(joined.handle, current, current.digest), /ARCHIVE_COPY_UNAVAILABLE/u)
  assert.equal(fx.controller.descriptor().epoch, 2)
  assert.equal(fx.controller.snapshot().checkpoint?.digest, result.checkpoint.digest)
  assert.equal(fx.controller.snapshot().history, null)
})
