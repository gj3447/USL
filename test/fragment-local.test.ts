import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, readFile, readdir, readlink, rename, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { temporary } from "./fixtures.js"
import { contractDigest } from "../src/contract-core.js"
import { createFragmentAnchor, createFragmentResolver, createFragmentResolverPolicy, fragmentByteDigest, type FragmentSourcePin } from "../src/addons/fragment-bindings.js"
import { createLocalFragmentReader } from "../src/addons/fragment-local.js"

async function fixture(t: TestContext) {
  const base = await temporary(t), root = join(base, "registered"), outside = join(base, "outside"); await mkdir(root); await mkdir(outside)
  const owner = "urn:test:local-fragments", scopeDigest = contractDigest("explicit local source registration"), original = "left target right", current = "heading left target right"
  const pin = (text: string, revision: string): FragmentSourcePin => ({ ownerNamespace: owner, sourceId: "urn:test:local-document", revisionId: `urn:test:${revision}`,
    representationId: "urn:test:source-text", mediaType: "text/markdown", byteDigest: fragmentByteDigest(Buffer.from(text)), byteLength: Buffer.byteLength(text) })
  await writeFile(join(root, "archive.md"), original); await writeFile(join(root, "current.md"), current); await writeFile(join(outside, "current.md"), current)
  const origin = { key: "urn:test:origin", pin: pin(original, "original"), workspace: "notes", path: "archive.md" }, candidate = { key: "urn:test:current", pin: pin(current, "current"), workspace: "notes", path: "current.md" }
  const anchor = createFragmentAnchor({ schema: "usl-fragment-anchor-input/v1", id: "urn:test:local-fragment", source: origin.pin,
    position: { type: "TextPositionSelector", start: 5, end: 11 }, provenance: ["urn:test:author-selection"], contextCodePoints: 4 }, Buffer.from(original))
  const reader = (path = "current.md") => createLocalFragmentReader({ schema: "usl-local-fragment-reader/v1", id: "urn:test:local-reader", ownerNamespace: owner,
    scopeDigest, roots: { notes: root }, sources: [origin, { ...candidate, path }] })
  const resolver = (port = reader(), version = 1) => {
    const now = Date.now(), policy = createFragmentResolverPolicy({ schema: "usl-fragment-resolver-policy/v1", id: "urn:test:local-policy", version, ownerNamespace: owner,
      scopeDigest, reader: port.descriptor, validFrom: new Date(now - 1000).toISOString(), validUntil: new Date(now + 60_000).toISOString(),
      sources: [origin, candidate].map(({ key, pin }) => ({ key, pin })), anchors: [{ id: anchor.id, digest: anchor.digest, originKey: origin.key }] })
    const host = createFragmentResolver(policy, port), request = (suffix: string) => ({ schema: "usl-fragment-search/v1", id: `urn:test:local-search:${suffix}`,
      policyDigest: policy.digest, scopeDigest, expectedAnchorDigest: anchor.digest, sourceKeys: [candidate.key] })
    return { host, request, policy }
  }
  return { base, root, outside, original, current, origin, candidate, anchor, owner, scopeDigest, reader, resolver }
}

test("CP08 local: moving a real file uses a new private registration while retaining original fragment identity and provenance", { skip: process.platform !== "linux" }, async t => {
  const fx = await fixture(t), before = fx.resolver(), observed = await before.host.search(fx.anchor, before.request("before"))
  assert.equal(observed.status, "MATCHED"); const original = JSON.stringify(fx.anchor)
  await mkdir(join(fx.root, "moved")); await rename(join(fx.root, "current.md"), join(fx.root, "moved/current.md"))
  assert.equal((await before.host.readMatch(observed, observed.candidates[0]!.id)).status, "HOLD")
  assert.equal((await before.host.search(fx.anchor, before.request("old-location"))).status, "HOLD")
  const after = fx.resolver(fx.reader("moved/current.md"), 2), current = await after.host.search(fx.anchor, after.request("moved"))
  assert.equal(current.status, "MATCHED"); assert.equal(current.anchor?.id, observed.anchor?.id); assert.equal(current.candidates[0]?.id, observed.candidates[0]?.id)
  assert.notEqual(after.policy.reader.digest, before.policy.reader.digest)
  assert.equal((await after.host.readMatch(observed, observed.candidates[0]!.id)).status, "HOLD")
  const read = await after.host.readMatch(current, current.candidates[0]!.id)
  assert.equal(read.status, "READ"); if (read.status === "READ") assert.equal(read.text, "target")
  assert.equal(JSON.stringify(fx.anchor), original); assert.equal(JSON.stringify(current).includes(fx.base), false)
})

test("CP08 local: deleting the origin snapshot cannot confirm an alias from a surviving quote", { skip: process.platform !== "linux" }, async t => {
  const fx = await fixture(t), run = fx.resolver(); await rm(join(fx.root, "archive.md"))
  const result = await run.host.search(fx.anchor, run.request("missing-origin"))
  assert.equal(result.status, "HOLD"); assert.equal(result.originVerification, "NOT_VERIFIED"); assert.equal(result.candidates.length, 0)
  assert.equal(await readFile(join(fx.root, "current.md"), "utf8"), fx.current)
})

test("CP08 local: leaf and parent symlinks cannot expose even byte-identical files outside the registered root", { skip: process.platform !== "linux" }, async t => {
  for (const parent of [false, true]) {
    const fx = await fixture(t)
    if (parent) await symlink(fx.outside, join(fx.root, "linked"))
    else { await rm(join(fx.root, "current.md")); await symlink(join(fx.outside, "current.md"), join(fx.root, "current.md")) }
    const run = fx.resolver(fx.reader(parent ? "linked/current.md" : "current.md")), result = await run.host.search(fx.anchor, run.request("symlink"))
    assert.equal(result.status, "HOLD"); assert.equal(result.candidates.length, 0); assert.equal(result.complete, false)
    assert.equal(JSON.stringify(result).includes(fx.outside), false)
  }
})

test("CP08 local: oversized, modified and FIFO sources fail without waiting for an unbounded stream", { skip: process.platform !== "linux" }, async t => {
  for (const kind of ["oversize", "modified", "fifo"] as const) {
    const fx = await fixture(t), run = fx.resolver()
    if (kind === "fifo") { await rm(join(fx.root, "current.md")); execFileSync("mkfifo", [join(fx.root, "current.md")]) }
    else await writeFile(join(fx.root, "current.md"), kind === "oversize" ? fx.current + "extra" : "!".repeat(fx.current.length))
    const result = await run.host.search(fx.anchor, run.request(kind))
    assert.equal(result.status, "HOLD"); assert.equal(result.complete, false)
  }
})

test("CP08 local: registration rejects traversal and the port independently checks source/reader/scope pins", { skip: process.platform !== "linux" }, async t => {
  const fx = await fixture(t)
  assert.throws(() => fx.reader("../outside/current.md"))
  assert.throws(() => fx.reader("/absolute.md"))
  const reader = fx.reader(), source = { key: fx.candidate.key, pin: fx.candidate.pin }, base = { source, ownerNamespace: fx.owner,
    policyDigest: contractDigest("policy"), scopeDigest: fx.scopeDigest, readerDigest: reader.descriptor.digest, maxBytes: fx.candidate.pin.byteLength, purpose: "CANDIDATE" as const }
  for (const change of [{ scopeDigest: contractDigest("other") }, { readerDigest: contractDigest("other") }, { maxBytes: base.maxBytes + 1 },
    { source: { ...source, pin: { ...source.pin, revisionId: "urn:test:other" } } }]) await assert.rejects(reader.readSource({ ...base, ...change }, new AbortController().signal), /outside/u)
})

test("CP08 local: directory and file descriptors are closed after successful and rejected reads", { skip: process.platform !== "linux" }, async t => {
  const fx = await fixture(t), reader = fx.reader()
  const opened = async () => {
    const links = await Promise.all((await readdir("/proc/self/fd")).map(fd => readlink("/proc/self/fd/" + fd).catch(() => "")))
    return links.filter(p => p.startsWith(fx.base)).length
  }
  const context = { source: { key: fx.candidate.key, pin: fx.candidate.pin }, ownerNamespace: fx.owner, policyDigest: contractDigest("policy"),
    scopeDigest: fx.scopeDigest, readerDigest: reader.descriptor.digest, maxBytes: fx.candidate.pin.byteLength, purpose: "CANDIDATE" as const }
  const before = await opened()
  for (let i = 0; i < 5; i++) {
    const result = await reader.readSource(context, new AbortController().signal)
    assert.equal(Object.isFrozen(result?.source), true, "returned provenance cannot mutate the private registration")
  }
  await rm(join(fx.root, "current.md")); assert.equal(await reader.readSource(context, new AbortController().signal), null)
  assert.equal(await opened(), before)
})

test("CP08 local: unchanged revision bytes at an owner-remapped path can serve as both origin and candidate", { skip: process.platform !== "linux" }, async t => {
  const fx = await fixture(t); await rename(join(fx.root, "archive.md"), join(fx.root, "moved-origin.md"))
  const reader = createLocalFragmentReader({ schema: "usl-local-fragment-reader/v1", id: "urn:test:same-revision-reader", ownerNamespace: fx.owner, scopeDigest: fx.scopeDigest,
    roots: { notes: fx.root }, sources: [{ ...fx.origin, path: "moved-origin.md" }] })
  const now = Date.now(), policy = createFragmentResolverPolicy({ schema: "usl-fragment-resolver-policy/v1", id: "urn:test:same-revision-policy", version: 1,
    ownerNamespace: fx.owner, scopeDigest: fx.scopeDigest, reader: reader.descriptor, validFrom: new Date(now - 1000).toISOString(), validUntil: new Date(now + 60_000).toISOString(),
    sources: [{ key: fx.origin.key, pin: fx.origin.pin }], anchors: [{ id: fx.anchor.id, digest: fx.anchor.digest, originKey: fx.origin.key }] })
  const resolver = createFragmentResolver(policy, reader), result = await resolver.search(fx.anchor, { schema: "usl-fragment-search/v1", id: "urn:test:same-revision-search",
    policyDigest: policy.digest, scopeDigest: fx.scopeDigest, expectedAnchorDigest: fx.anchor.digest, sourceKeys: [fx.origin.key] })
  assert.equal(result.status, "MATCHED"); assert.equal(result.usage.readCalls, 1)
  assert.deepEqual(result.candidates[0]?.position, fx.anchor.origin.position)
  assert.equal((await resolver.readMatch(result, result.candidates[0]!.id)).status, "READ")
})
