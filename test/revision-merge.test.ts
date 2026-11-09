import assert from "node:assert/strict"
import { test } from "node:test"
import { contractDigest } from "../src/contract-core.js"
import { combineRevisionHistories, createRevisionConsumer, createRevisionHistory, createRevisionMergePolicy, createRevisionPayload,
  inspectRevisionHistory, readRevisionRepresentation, sealRevision, type RevisionHistory, type RevisionRecord, type RevisionMergePolicy } from "../src/addons/revision-merge.js"

const owner = "urn:test:owner", resource = { ownerNamespace: owner, nativeId: "memory" }, role = "body", mediaType = "text/plain"
const payload = (text: string) => createRevisionPayload(Buffer.from(text))
const reference = (r: RevisionRecord) => ({ id: r.id, digest: r.digest })
const newStore = (initial?: RevisionHistory, policies: readonly RevisionMergePolicy[] = [], limits: Record<string, number> = {}) => createRevisionConsumer({ ownerNamespace: owner,
  ...(initial ? { initialHistory: initial, expectedHistoryDigest: initial.digest } : {}), policies, limits })
type Store = ReturnType<typeof newStore>
const writer = (store: Store, name = "writer", policies: readonly RevisionMergePolicy[] = [], allowWithdraw = false) => store.issueWriter({
  actorId: `urn:actor:${name}`, writerId: `urn:device:${name}`, resources: ["memory", "another"], policies: policies.map(({ id, version, digest }) => ({ id, version, digest })), allowWithdraw })
const command = (store: Store, op: string, parents: readonly RevisionRecord[], text: string, extra: Record<string, unknown> = {}) => ({
  schema: "usl-revision-author/v1", operationId: `urn:operation:${op}`, expectedHistoryDigest: store.snapshot().digest,
  nativeId: "memory", parents: parents.map(reference), kind: "CONTENT", content: [{ role, mediaType, payload: payload(text) }],
  sources: [`urn:source:${op}`], declaredAt: null, ...extra })
const join = (a: RevisionHistory, b: RevisionHistory, limits: Record<string, number> = {}) => combineRevisionHistories(a, b, {
  allowedOwnerNamespace: owner, expectedLeftDigest: a.digest, expectedRightDigest: b.digest }, limits)
const textAt = (history: RevisionHistory, r: RevisionRecord) => new TextDecoder().decode(readRevisionRepresentation(history, {
  revision: reference(r), representationId: r.representations[0]!.id, expectedByteDigest: r.representations[0]!.byteDigest }).bytes)
function baseHistory(text = "original", type = mediaType) {
  const store = newStore(), w = writer(store, "base"), result = store.author(w, command(store, "base", [], text, { content: [{ role, mediaType: type, payload: payload(text) }] }))
  return { history: result.history, revision: result.revision }
}
function forks(leftText = "left", rightText = "right", type = mediaType) {
  const base = baseHistory("original", type), a = newStore(base.history), b = newStore(base.history)
  const left = a.author(writer(a, "left"), command(a, "left", [base.revision], leftText, { declaredAt: "2099-01-01T00:00:00Z", content: [{ role, mediaType: type, payload: payload(leftText) }] }))
  const right = b.author(writer(b, "right"), command(b, "right", [base.revision], rightText, { declaredAt: "1999-01-01T00:00:00Z", content: [{ role, mediaType: type, payload: payload(rightText) }] }))
  return { base, left, right }
}
function policy(mode: "PRESERVE_CONFLICTS" | "SELECT_REPRESENTATION" | "GROW_ONLY_STRING_SET") {
  return createRevisionMergePolicy({ schema: "usl-revision-merge-policy/v1", id: `urn:policy:${mode}`, version: 1, mode,
    selector: mode === "PRESERVE_CONFLICTS" ? null : { role, mediaType: mode === "GROW_ONLY_STRING_SET" ? "application/vnd.usl.gset+json" : mediaType } })
}
const mergeCommand = (store: Store, p: RevisionMergePolicy, op: string, chosen: string | null = null) => ({ schema: "usl-revision-merge/v1",
  operationId: `urn:operation:${op}`, expectedHistoryDigest: store.snapshot().digest, nativeId: "memory",
  expectedFrontier: store.inspect().resources.find(r => r.resource.nativeId === "memory")!.frontier,
  policy: { id: p.id, version: p.version, digest: p.digest }, chosenRevision: chosen, sources: [`urn:source:${op}`], declaredAt: null })
function manual(id: string, parents: string[], text: string, extra: Record<string, unknown> = {}) {
  const p = payload(text)
  const revision = sealRevision({ schema: "usl-revision-record/v1", id: `urn:revision:${id}`, resource, epoch: 1,
    actor: { id: `urn:actor:${id}`, incarnation: `urn:incarnation:${id}`, writerId: `urn:device:${id}`, counter: 1 }, operationId: `urn:op:${id}`,
    parents, kind: "CONTENT", representations: [{ id: `urn:representation:${id}`, role, mediaType, byteDigest: p.digest, bytes: p.bytes }],
    sources: [`urn:source:${id}`], declaredAt: null, merge: null, derivedFrom: [], ...extra })
  return { revision, payload: p }
}
const historyOf = (...rows: ReturnType<typeof manual>[]) => createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 1,
  revisions: rows.map(r => r.revision), payloads: rows.map(r => r.payload) })

test("CP12: concurrent offline branches retain both exact bytes and provenance; clocks choose no winner", () => {
  const f = forks(), result = join(f.left.history, f.right.history)
  assert.equal(result.analysis.integrity, "READY"); assert.equal(result.analysis.resources[0]?.state, "CONFLICT")
  assert.equal(result.analysis.resources[0]?.frontier.length, 2)
  assert.equal(textAt(result.history, f.left.revision), "left"); assert.equal(textAt(result.history, f.right.revision), "right")
  assert.deepEqual(result.history.revisions.find(r => r.id === f.left.revision.id)?.sources, ["urn:source:left"])
  assert.equal(result.activation, "NOT_PERFORMED"); assert.equal(result.analysis.freshness, "OBSERVED_HISTORY_ONLY")
})

test("CP12: graph union is commutative, associative and idempotent under the declared bounds", () => {
  const f = forks(), c = newStore(f.base.history), third = c.author(writer(c, "third"), command(c, "third", [f.base.revision], "third"))
  assert.equal(join(f.left.history, f.right.history).history.digest, join(f.right.history, f.left.history).history.digest)
  const ab = join(f.left.history, f.right.history).history, bc = join(f.right.history, third.history).history
  assert.equal(join(ab, third.history).history.digest, join(f.left.history, bc).history.digest)
  const duplicate = join(ab, ab); assert.equal(duplicate.history.digest, ab.digest); assert.equal(duplicate.addedRevisions, 0)
  const { digest: _, ...body } = ab
  const reversed = createRevisionHistory({ ...body, revisions: [...ab.revisions].reverse(), payloads: [...ab.payloads].reverse() })
  assert.equal(reversed.digest, ab.digest)
})

test("CP12: causal successors replace only their ancestors, regardless of declared time", () => {
  const store = newStore(), w = writer(store), a = store.author(w, command(store, "a", [], "a", { declaredAt: "2099-01-01T00:00:00Z" }))
  const b = store.author(w, command(store, "b", [a.revision], "b", { declaredAt: "1999-01-01T00:00:00Z" }))
  assert.equal(b.analysis.resources[0]?.state, "SINGLE_KNOWN_HEAD")
  assert.deepEqual(b.analysis.resources[0]?.frontier, [reference(b.revision)])
  assert.equal(a.revision.resource.nativeId, b.revision.resource.nativeId)
  assert.notEqual(a.revision.id, b.revision.id); assert.notEqual(a.revision.representations[0]?.id, b.revision.representations[0]?.id)
})

test("CP12: restored consumers issue new actor incarnations and serialized handles confer no writing capability", () => {
  const base = baseHistory(), a = newStore(base.history), b = newStore(base.history), wa = writer(a, "same-device"), wb = writer(b, "same-device")
  assert.notEqual(wa.incarnation, wb.incarnation)
  assert.throws(() => b.author(wa, command(b, "foreign", [base.revision], "x")), /WRITER_NOT_AUTHORIZED/u)
  assert.throws(() => a.author(structuredClone(wa), command(a, "clone", [base.revision], "x")), /WRITER_NOT_AUTHORIZED/u)
  const ra = a.author(wa, command(a, "a", [base.revision], "a")), rb = b.author(wb, command(b, "b", [base.revision], "b"))
  assert.equal(join(ra.history, rb.history).analysis.resources[0]?.state, "CONFLICT")
})

test("CP12: actor counter reuse with different valid payloads is preserved as an integrity conflict", () => {
  const actor = { id: "urn:actor:cloned", incarnation: "urn:incarnation:cloned", writerId: "urn:device:cloned", counter: 1 }
  const a = manual("a", [], "first", { actor }), b = manual("b", [], "second", { actor })
  const merged = join(historyOf(a), historyOf(b))
  assert.equal(merged.analysis.integrity, "HOLD"); assert.ok(merged.analysis.issues.some(i => i.code === "ACTOR_COUNTER_REUSE"))
  assert.equal(textAt(merged.history, a.revision), "first"); assert.equal(textAt(merged.history, b.revision), "second")
  const store = newStore(merged.history), w = writer(store)
  assert.throws(() => store.author(w, command(store, "blocked", [a.revision], "third")), /HISTORY_INTEGRITY_HOLD/u)
})

test("CP12: actor incarnation reassignment and causal counter regression are distinguished", () => {
  const actor = { id: "urn:actor:one", incarnation: "urn:incarnation:one", writerId: "urn:device:one", counter: 2 }
  const a = manual("a", [], "a", { actor }), regression = manual("b", [a.revision.id], "b", { actor: { ...actor, counter: 1 } })
  assert.ok(inspectRevisionHistory(historyOf(a, regression)).issues.some(i => i.code === "ACTOR_COUNTER_REGRESSION"))
  const rebound = manual("c", [a.revision.id], "c", { actor: { ...actor, counter: 3, writerId: "urn:device:clone" } })
  assert.ok(inspectRevisionHistory(historyOf(a, rebound)).issues.some(i => i.code === "ACTOR_INCARNATION_REBOUND"))
})

test("CP12: payload and representation identity are independent, and reads do not mutate recorded bytes", () => {
  const original = new Uint8Array([0, 255, 17]), captured = createRevisionPayload(original); original[0] = 42
  const store = newStore(), w = writer(store), result = store.author(w, command(store, "binary", [], "", { content: [
    { role: "raw", mediaType: "application/octet-stream", payload: captured }, { role: "summary", mediaType, payload: payload("description") },
  ] }))
  const r = result.revision, representation = r.representations.find(p => p.role === "raw")!
  const selection = { revision: reference(r), representationId: representation.id, expectedByteDigest: representation.byteDigest }
  const first = readRevisionRepresentation(result.history, selection); assert.deepEqual([...first.bytes], [0, 255, 17]); first.bytes[0] = 99
  assert.deepEqual([...readRevisionRepresentation(result.history, selection).bytes], [0, 255, 17])
  assert.equal(r.representations.length, 2)
  assert.equal(result.analysis.actorAuthentication, "NOT_PERFORMED"); assert.equal(result.analysis.semanticTruth, "NOT_EVALUATED")
})

test("CP12: identical concurrent values are still distinct decisions with preserved provenance", () => {
  const f = forks("same", "same"), result = join(f.left.history, f.right.history)
  assert.equal(result.analysis.resources[0]?.state, "CONFLICT")
  assert.equal(result.analysis.resources[0]?.frontier.length, 2)
  assert.equal(f.left.revision.representations[0]?.byteDigest, f.right.revision.representations[0]?.byteDigest)
  assert.notEqual(f.left.revision.digest, f.right.revision.digest)
})

test("CP12: operation/revision/representation identity collisions do not become idempotent imports", () => {
  const a = manual("a", [], "one")
  for (const extra of [{ operationId: a.revision.operationId }, { id: a.revision.id },
    { representations: [{ ...a.revision.representations[0], byteDigest: payload("two").digest, bytes: 3 }] }]) {
    const b = manual("b", [], "two", extra), merged = join(historyOf(a), historyOf(b))
    assert.equal(merged.analysis.integrity, "HOLD"); assert.equal(merged.history.revisions.length, 2); assert.equal(merged.history.payloads.length, 2)
  }
})

test("CP12: missing parents remain pending until supplied; cycles and cross-resource parents are distinct", () => {
  const a = manual("a", [], "a"), b = manual("b", [a.revision.id], "b")
  const incomplete = historyOf(b)
  assert.ok(inspectRevisionHistory(incomplete).issues.some(i => i.code === "MISSING_PARENT"))
  assert.equal(join(incomplete, historyOf(a)).analysis.integrity, "READY")
  const cycle = historyOf(manual("a", ["urn:revision:b"], "a"), manual("b", ["urn:revision:a"], "b"))
  assert.ok(inspectRevisionHistory(cycle).issues.some(i => i.code === "PARENT_CYCLE"))
  const foreign = manual("foreign", [a.revision.id], "foreign", { resource: { ...resource, nativeId: "another" } })
  assert.ok(inspectRevisionHistory(historyOf(a, foreign)).issues.some(i => i.code === "CROSS_RESOURCE_PARENT"))
})

test("CP12: exact local operation retries do not allocate a new revision, while changed retries fail", () => {
  const store = newStore(), w = writer(store), cmd = command(store, "retry", [], "one"), first = store.author(w, cmd)
  const replay = store.author(w, cmd)
  assert.equal(replay.status, "REPLAYED"); assert.equal(replay.history.digest, first.history.digest)
  assert.throws(() => store.author(w, { ...cmd, content: [{ role, mediaType, payload: payload("two") }] }), /OPERATION_RETRY_CHANGED/u)
  const second = store.author(w, command(store, "next", [first.revision], "next"))
  assert.equal(second.revision.actor.counter, 2)
})

test("CP12: preserve policy leaves both parents untouched; manual selection creates a new pinned merge revision", () => {
  const f = forks(), combined = join(f.left.history, f.right.history).history, preserve = policy("PRESERVE_CONFLICTS"), select = policy("SELECT_REPRESENTATION")
  const store = newStore(combined, [preserve, select]), w = writer(store, "merge", [preserve, select])
  const held = store.merge(w, mergeCommand(store, preserve, "preserve"))
  assert.equal(held.status, "CONFLICT_PRESERVED"); assert.equal(store.snapshot().digest, combined.digest)
  const cmd = mergeCommand(store, select, "select", f.right.revision.id), result = store.merge(w, cmd)
  assert.equal(result.status, "APPENDED"); assert.ok("revision" in result)
  if (!("revision" in result)) throw new Error("missing merged revision")
  assert.equal(textAt(result.history, result.revision), "right")
  assert.equal(result.revision.actor.counter, 1)
  assert.deepEqual(new Set(result.revision.parents), new Set([f.left.revision.id, f.right.revision.id]))
  assert.equal(result.revision.merge?.policy.digest, select.digest)
  assert.equal(result.revision.merge?.chosenRevision, f.right.revision.id)
  assert.equal(result.revision.merge?.scope, "SELECTED_REPRESENTATION_ONLY")
  assert.equal(textAt(result.history, f.left.revision), "left")
  assert.equal(store.merge(w, cmd).status, "REPLAYED")
})

test("CP12: registered grow-only set policy is deterministic across input order and preserves all source bytes", () => {
  const type = "application/vnd.usl.gset+json", base = baseHistory('["root"]', type), p = policy("GROW_ONLY_STRING_SET")
  const a = newStore(base.history), b = newStore(base.history)
  const left = a.author(writer(a, "left"), command(a, "left", [base.revision], "", { content: [{ role, mediaType: type, payload: payload('["z","root"]') }] }))
  const right = b.author(writer(b, "right"), command(b, "right", [base.revision], "", { content: [{ role, mediaType: type, payload: payload('["root","a"]') }] }))
  const states = [join(left.history, right.history).history, join(right.history, left.history).history]
  const outputs = states.map((h, index) => {
    const store = newStore(h, [p]), w = writer(store, `merge-${index}`, [p]), result = store.merge(w, mergeCommand(store, p, `merge-${index}`))
    if (!("revision" in result)) throw new Error("merge did not produce a revision")
    assert.equal(textAt(result.history, left.revision), '["z","root"]')
    assert.equal(textAt(result.history, right.revision), '["root","a"]')
    assert.equal(textAt(result.history, result.revision), '["a","root","z"]\n')
    return result
  })
  assert.equal(outputs[0]!.revision.merge?.planDigest, outputs[1]!.revision.merge?.planDigest)
  assert.notEqual(outputs[0]!.revision.id, outputs[1]!.revision.id)
  assert.equal(join(outputs[0]!.history, outputs[1]!.history).analysis.resources[0]?.state, "CONFLICT")
})

test("CP12: a set removal or list-like duplicate is never silently converted into grow-only set semantics", () => {
  const type = "application/vnd.usl.gset+json", p = policy("GROW_ONLY_STRING_SET")
  for (const invalid of ['["changed"]', '["root","root"]', '["root",3]', '["root","\\ud800"]']) {
    const base = baseHistory('["root"]', type), a = newStore(base.history), b = newStore(base.history)
    const left = a.author(writer(a, "a"), command(a, "a", [base.revision], "", { content: [{ role, mediaType: type, payload: payload(invalid) }] }))
    const right = b.author(writer(b, "b"), command(b, "b", [base.revision], "", { content: [{ role, mediaType: type, payload: payload('["root","valid"]') }] }))
    const store = newStore(join(left.history, right.history).history, [p]), before = store.snapshot(), w = writer(store, "merge", [p])
    assert.throws(() => store.merge(w, mergeCommand(store, p, "invalid")))
    assert.equal(store.snapshot().digest, before.digest)
  }
})

test("CP12: a resealed forged merge result is detected independently of its metadata digest", () => {
  const f = forks(), p = policy("SELECT_REPRESENTATION"), store = newStore(join(f.left.history, f.right.history).history, [p])
  const merged = store.merge(writer(store, "merge", [p]), mergeCommand(store, p, "merge", f.left.revision.id))
  if (!("revision" in merged)) throw new Error("missing merge")
  const { digest: _, ...body } = merged.revision, different = payload("forged")
  const forged = sealRevision({ ...body, representations: [{ ...body.representations[0], byteDigest: different.digest, bytes: different.bytes }] })
  const changed = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 1,
    revisions: [...merged.history.revisions.filter(r => r.id !== forged.id), forged], payloads: [...merged.history.payloads, different] })
  assert.ok(inspectRevisionHistory(changed).issues.some(i => i.code === "MERGE_RESULT_MISMATCH"))
})

test("CP12: stale history/frontier, unregistered policy and revoked/scoped writer handles cannot author", () => {
  const f = forks(), p = policy("SELECT_REPRESENTATION"), store = newStore(join(f.left.history, f.right.history).history, [p]), w = writer(store, "merge")
  assert.throws(() => store.merge(w, mergeCommand(store, p, "denied", f.left.revision.id)), /MERGE_POLICY_NOT_ALLOWED/u)
  const granted = writer(store, "granted", [p]), cmd = mergeCommand(store, p, "stale", f.left.revision.id)
  assert.throws(() => store.merge(granted, { ...cmd, expectedHistoryDigest: `sha256:${"0".repeat(64)}` }), /STALE_HISTORY/u)
  assert.throws(() => store.merge(granted, { ...cmd, expectedFrontier: [reference(f.left.revision)] }), /FRONTIER/u)
  const scoped = store.issueWriter({ actorId: "urn:actor:limited", writerId: "urn:device:limited", resources: ["another"], policies: [], allowWithdraw: false })
  assert.throws(() => store.author(scoped, command(store, "scope", [f.left.revision], "x")), /RESOURCE_NOT_ALLOWED/u)
  store.revokeWriter(granted); assert.throws(() => store.merge(granted, cmd), /WRITER_NOT_AUTHORIZED/u)
})

test("CP12: foreign owner, epoch, content pins and malformed base64 are rejected before import changes state", () => {
  const base = baseHistory(), store = newStore(base.history), before = store.snapshot().digest
  assert.throws(() => store.importHistory(base.history, `sha256:${"0".repeat(64)}`), /IMPORT_PIN/u)
  const epoch = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 2, revisions: base.history.revisions, payloads: base.history.payloads })
  assert.throws(() => store.importHistory(epoch, epoch.digest), /EPOCH_REJOIN_REQUIRED/u)
  const foreign = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: "urn:foreign", epoch: 1, revisions: [], payloads: [] })
  assert.throws(() => store.importHistory(foreign, foreign.digest), /OWNER_NAMESPACE/u)
  const bad = structuredClone(base.history) as any; bad.payloads[0].base64 += "!"
  assert.throws(() => store.importHistory(bad, base.history.digest), /PAYLOAD_DIGEST/u)
  assert.equal(store.snapshot().digest, before)
  assert.throws(() => createRevisionConsumer({ ownerNamespace: owner, expectedHistoryDigest: base.history.digest }), /INITIAL_HISTORY_PIN/u)
  assert.throws(() => createRevisionConsumer({ ownerNamespace: owner, initialHistory: base.history }), /INITIAL_HISTORY_PIN/u)
})

test("CP12: large shared source bytes are retained while typed set output is canonical and bounded", () => {
  const type = "application/vnd.usl.gset+json", source = " ".repeat(900_000) + "[]", p = policy("GROW_ONLY_STRING_SET")
  const base = baseHistory(source, type), a = newStore(base.history), b = newStore(base.history)
  const edit = (store: Store, name: string) => store.author(writer(store, name), command(store, name, [base.revision], "", { content: [{ role, mediaType: type, payload: payload(source) }] }))
  const left = edit(a, "a"), right = edit(b, "b"), store = newStore(join(left.history, right.history).history, [p])
  const result = store.merge(writer(store, "merge", [p]), mergeCommand(store, p, "merge-large"))
  if (!("revision" in result)) throw new Error("missing merge")
  assert.equal(textAt(result.history, result.revision), "[]\n")
  assert.equal(textAt(result.history, left.revision), source)
  assert.equal(result.history.payloads.length, 2)
})

test("CP12: count, payload, depth, graph-work and cumulative writer budgets are enforced", () => {
  const a = manual("a", [], "one"), b = manual("b", [a.revision.id], "two"), c = manual("c", [b.revision.id], "three"), history = historyOf(a, b, c)
  for (const limits of [{ maxRevisions: 2 }, { maxPayloadBytes: 1 }, { maxEdges: 1 }, { maxDepth: 1 }, { maxSteps: 1 }]) assert.throws(() => inspectRevisionHistory(history, limits))
  const store = newStore(undefined, [], { maxWriters: 1 }), first = writer(store)
  store.revokeWriter(first); assert.throws(() => writer(store, "new"), /WRITER_BUDGET/u)
})

test("CP12: imported claims for a live incarnation revoke the local writer instead of reusing its counters", () => {
  const store = newStore(), w = writer(store), first = store.author(w, command(store, "first", [], "one"))
  const claim = manual("external", [first.revision.id], "other", { actor: { ...first.revision.actor, counter: 2 } })
  const incoming = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 1,
    revisions: [first.revision, claim.revision], payloads: [...first.history.payloads, claim.payload] })
  assert.deepEqual(store.importHistory(incoming, incoming.digest).revokedWriterIncarnations, [w.incarnation])
  assert.throws(() => store.author(w, command(store, "next", [claim.revision], "x")), /WRITER_NOT_AUTHORIZED/u)
})

test("CP12 tombstone boundary: old backups and concurrent updates cannot reactivate a known withdrawn identity", () => {
  const base = baseHistory(), deleted = newStore(base.history), updated = newStore(base.history)
  const w = writer(deleted, "deleter", [], true)
  const tombstone = deleted.author(w, command(deleted, "delete", [base.revision], "", { kind: "TOMBSTONE", content: [] }))
  assert.equal(tombstone.analysis.resources[0]?.state, "WITHDRAWN")
  deleted.importHistory(base.history, base.history.digest); assert.equal(deleted.inspect().resources[0]?.state, "WITHDRAWN")
  const update = updated.author(writer(updated, "offline"), command(updated, "offline", [base.revision], "offline update"))
  const combined = deleted.importHistory(update.history, update.history.digest)
  assert.equal(combined.analysis.resources[0]?.state, "DELETE_CONFLICT")
  assert.equal(textAt(combined.history, update.revision), "offline update")
  assert.throws(() => deleted.author(w, command(deleted, "revive", [update.revision], "revive")), /WITHDRAWN_RESOURCE/u)
  const revival = manual("revival", [tombstone.revision.id], "revived")
  const attempted = createRevisionHistory({ schema: "usl-revision-history/v1", ownerNamespace: owner, epoch: 1,
    revisions: [...tombstone.history.revisions, revival.revision], payloads: [...tombstone.history.payloads, revival.payload] })
  assert.equal(inspectRevisionHistory(attempted).resources[0]?.state, "REVIVAL_BLOCKED")
})
