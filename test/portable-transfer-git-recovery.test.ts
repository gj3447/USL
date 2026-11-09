import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { access, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { captureGitStatePackage, confirmGitStateCapture, discardGitStateCapture, inspectGitStateCapture } from "../src/addons/portable-transfer-git-recovery.js"
import { openCooperativeSnapshotOwner } from "../src/addons/portable-snapshot-owner.js"
import { dirtyPackageFixture } from "./git-state-package-fixture.js"
import { contractDigest } from "../src/contract-core.js"

async function fixture(t: TestContext) {
  const f = await dirtyPackageFixture(t)
  const request = { ...f.request, schema: "usl-git-state-capture/v1", requestId: "capture:one", maxAttempts: 3 }
  return { ...f, request }
}
async function killed(t: TestContext, root: string, input: unknown) {
  const spec = join(root, `worker-${Date.now()}.json`); await writeFile(spec, JSON.stringify(input))
  const child = spawn(process.execPath, ["--import", "tsx", "test/helpers/git-capture-worker.ts", spec], { stdio: ["ignore", "ignore", "pipe", "ipc"] })
  let stderr = ""; child.stderr?.on("data", b => { stderr += String(b) })
  const closed = once(child, "close"), timer = setTimeout(() => child.kill("SIGKILL"), 8000)
  t.after(async () => { clearTimeout(timer); child.kill("SIGKILL"); await closed })
  const event = await Promise.race([once(child, "message").then(([m]) => m as { operationDirectory: string; artifactPath: string }), closed.then(() => { throw new Error(stderr || "capture worker exited") })])
  child.kill("SIGKILL"); await closed; clearTimeout(timer); return event
}

test("capture reuses verified completion and rejects a changed request or changed published bytes", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), first = await captureGitStatePackage(f.request)
  assert.equal(first.status, "COMPLETE"); if (first.status !== "COMPLETE") return
  await rm(f.source, { recursive: true })
  const repeat = await captureGitStatePackage(f.request)
  assert.equal(repeat.status, "COMPLETE"); if (repeat.status !== "COMPLETE") return
  assert.equal(repeat.artifactPath, first.artifactPath); assert.equal(repeat.attempts, 1); assert.equal(repeat.reused, true)
  await assert.rejects(captureGitStatePackage({ ...f.request, observedAt: "2026-11-10T08:00:00Z" }), /different inputs/)
  await writeFile(join(first.historyPath, "repo.bundle"), "tampered")
  await assert.rejects(inspectGitStateCapture(f.request), /bytes|digest/)
  await assert.rejects(captureGitStatePackage(f.request), /bytes|digest/)
})

test("unfinished initial control write can be retried, but missing intent cannot erase an existing attempt", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t)
  const key = contractDigest({ ownerNamespace: f.request.ownerNamespace, requestId: f.request.requestId }).slice(7)
  const operation = join(f.backup, `.usl-git-capture-${key}`)
  await mkdir(operation, { mode: 0o700 })
  await writeFile(join(operation, ".usl-state-11111111-1111-4111-8111-111111111111.tmp"), '{"partial":', { mode: 0o600 })
  const first = await captureGitStatePackage(f.request)
  assert.equal(first.status, "COMPLETE"); if (first.status !== "COMPLETE") return
  assert.equal(first.attempts, 1)
  const second = await fixture(t), event = await killed(t, second.root, { request: second.request, phase: "STAGING" })
  await rm(join(event.operationDirectory, "operation.json"))
  await assert.rejects(captureGitStatePackage(second.request), /owner inspection/)
  assert.equal(await access(join(event.operationDirectory, "work")).then(() => true, () => false), true)
})

test("capture never overwrites a foreign destination or publishes a tampered READY artifact", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), key = contractDigest({ ownerNamespace: f.request.ownerNamespace, requestId: f.request.requestId }).slice(7)
  const foreign = join(f.backup, `usl-git-capture-${key}`)
  await mkdir(foreign); await writeFile(join(foreign, "keep"), "owner data")
  await assert.rejects(captureGitStatePackage(f.request), /owner inspection|existing/)
  assert.equal(await readFile(join(foreign, "keep"), "utf8"), "owner data")
  const g = await fixture(t)
  await assert.rejects(captureGitStatePackage(g.request, { checkpoint: async event => {
    if (event.phase === "READY") {
      const journal = JSON.parse(await readFile(join(event.operationDirectory, "operation.json"), "utf8"))
      await writeFile(join(event.operationDirectory, "work", journal.child, "history", "repo.bundle"), "corrupt")
    }
  } }), /bytes|digest/)
  assert.equal((await readdir(g.backup)).some(name => name.startsWith("usl-git-capture-")), false)
})

for (const phase of ["STAGING", "COPY_IO", "READY"] as const) test(`actual SIGKILL at ${phase} retains a partial request and restarts within its cumulative budget`, { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), event = await killed(t, f.root, { request: f.request, phase })
  // A Git child may still be finishing after the controller dies. Its inherited
  // lock prevents recovery from removing the stage while it is alive.
  const end = Date.now() + 5000
  while (Date.now() < end && (await inspectGitStateCapture(f.request)).status === "BUSY") await new Promise(r => setTimeout(r, 20))
  assert.equal((await inspectGitStateCapture(f.request)).status, "PARTIAL")
  assert.equal(await access(event.artifactPath).then(() => true, () => false), false)
  const result = await captureGitStatePackage(f.request)
  assert.equal(result.status, "COMPLETE"); if (result.status !== "COMPLETE") return
  assert.equal(result.attempts, 2); assert.equal(result.reservedDurationMs, 120_000)
  assert.equal(await readFile(join(f.source, "note.txt"), "utf8"), "working\n")
})

test("publication response loss requires explicit confirmation and never duplicates or discards the artifact", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), event = await killed(t, f.root, { request: f.request, phase: "PUBLISHED" })
  const report = await inspectGitStateCapture(f.request)
  assert.equal(report.status, "PUBLISHED_UNCONFIRMED"); if (report.status !== "PUBLISHED_UNCONFIRMED") return
  assert.equal((await captureGitStatePackage(f.request)).status, "PUBLISHED_UNCONFIRMED")
  await assert.rejects(discardGitStateCapture(f.request), /cannot be discarded/)
  await assert.rejects(confirmGitStateCapture(f.request, "sha256:" + "0".repeat(64)), /pin/)
  const complete = await confirmGitStateCapture(f.request, report.expectedPackageDigest)
  assert.equal(complete.status, "COMPLETE"); assert.equal(complete.artifactPath, event.artifactPath); assert.equal(complete.attempts, 1)
})

test("SIGKILL after COMPLETE reuses the original verified result without another capture", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), event = await killed(t, f.root, { request: f.request, phase: "COMPLETE" })
  const result = await captureGitStatePackage(f.request)
  assert.equal(result.status, "COMPLETE"); if (result.status !== "COMPLETE") return
  assert.equal(result.artifactPath, event.artifactPath); assert.equal(result.attempts, 1)
})

test("discard preserves unrelated files and cannot reset exhausted capture attempts", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), request = { ...f.request, maxAttempts: 1 }
  const event = await killed(t, f.root, { request, phase: "READY" })
  const sentinel = join(f.backup, "unrelated.txt"); await writeFile(sentinel, "keep")
  const result = await discardGitStateCapture(request)
  assert.equal(result.attempts, 1); assert.equal(result.status, "DISCARDED_PARTIAL")
  assert.equal(await readFile(sentinel, "utf8"), "keep")
  assert.equal(await access(join(event.operationDirectory, "work")).then(() => true, () => false), false)
  await assert.rejects(captureGitStatePackage(request), /attempt budget/)
})

test("partial cleanup refuses a foreign symlink inside its staging", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), event = await killed(t, f.root, { request: f.request, phase: "STAGING" })
  const external = join(f.root, "external"); await mkdir(external); await writeFile(join(external, "keep"), "keep")
  await symlink(external, join(event.operationDirectory, "work", "outside"))
  await assert.rejects(discardGitStateCapture(f.request), /foreign|special/)
  assert.equal(await readFile(join(external, "keep"), "utf8"), "keep")
})

test("a surviving registered subprocess keeps the capture fenced after its parent dies", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), ready = join(f.root, "child.pid"), done = join(f.root, "child.done")
  await killed(t, f.root, { request: f.request, phase: "STAGING", descendant: { ready, done } })
  const pid = Number(await readFile(ready, "utf8")); t.after(() => { try { process.kill(pid, "SIGKILL") } catch { /* exited */ } })
  assert.equal((await inspectGitStateCapture(f.request)).status, "BUSY")
  await assert.rejects(discardGitStateCapture(f.request), /SNAPSHOT_BUSY/)
  const end = Date.now() + 4000
  while (Date.now() < end && (await inspectGitStateCapture(f.request)).status === "BUSY") await new Promise(r => setTimeout(r, 20))
  assert.equal(await readFile(done, "utf8"), "done")
  assert.equal((await inspectGitStateCapture(f.request)).status, "PARTIAL")
  await discardGitStateCapture(f.request)
})

test("owner snapshot capture validates the real lease, and a stale owner pin cannot confirm an interrupted publication", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), ownerOptions = { controlDirectory: join(f.root, "owner"), sourceRoot: f.source,
    ownerNamespace: f.request.ownerNamespace, resourceId: "repo", initialRevision: "owner-r1" }
  const owner = await openCooperativeSnapshotOwner(ownerOptions), pin = (await owner.inspect()).pin
  const request = { ...f.request, ownerSnapshot: pin }
  await assert.rejects(captureGitStatePackage(request), /registered host provider/)
  await killed(t, f.root, { request, phase: "PUBLISHED", ownerOptions })
  const report = await inspectGitStateCapture(request)
  assert.equal(report.status, "PUBLISHED_UNCONFIRMED"); if (report.status !== "PUBLISHED_UNCONFIRMED") return
  await owner.mutate(pin, "owner-r2", async () => { await writeFile(join(f.source, "note.txt"), "owner changed") })
  await assert.rejects(confirmGitStateCapture(request, report.expectedPackageDigest, { owner }), /revision/)
  assert.equal((await inspectGitStateCapture(request)).status, "PUBLISHED_UNCONFIRMED")
})

test("real owner capture excludes a cooperative writer and records the capture-time lease without recapturing on retry", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), owner = await openCooperativeSnapshotOwner({ controlDirectory: join(f.root, "owner"), sourceRoot: f.source,
    ownerNamespace: f.request.ownerNamespace, resourceId: "repo", initialRevision: "r1" })
  const pin = (await owner.inspect()).pin, request = { ...f.request, ownerSnapshot: pin }; let writes = 0
  const result = await captureGitStatePackage(request, { owner, checkpoint: async event => {
    if (event.phase === "READY") await assert.rejects(owner.mutate(pin, "r2", async () => { writes++ }), /SNAPSHOT_BUSY/)
  } })
  assert.equal(result.status, "COMPLETE"); if (result.status !== "COMPLETE") return
  assert.equal(writes, 0); assert.equal(result.ownerLease?.profile, "COOPERATIVE_FILE_LOCK")
  assert.deepEqual(result.ownerSnapshot, pin)
  const next = await owner.mutate(pin, "r2", async () => { await writeFile(join(f.source, "note.txt"), "new owner revision") })
  const oldResult = await captureGitStatePackage(request)
  assert.equal(oldResult.status, "COMPLETE"); if (oldResult.status !== "COMPLETE") return
  assert.equal(oldResult.packageDigest, result.packageDigest); assert.equal(oldResult.freshness, "CAPTURE_TIME_ONLY")
  await assert.rejects(captureGitStatePackage({ ...request, ownerSnapshot: next }, { owner }), /different inputs/)
})

test("owner publication confirmation acquires and records a fresh lease for the same pinned revision", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), ownerOptions = { controlDirectory: join(f.root, "owner"), sourceRoot: f.source,
    ownerNamespace: f.request.ownerNamespace, resourceId: "repo", initialRevision: "r1" }
  const owner = await openCooperativeSnapshotOwner(ownerOptions), request = { ...f.request, ownerSnapshot: (await owner.inspect()).pin }
  const event = await killed(t, f.root, { request, phase: "PUBLISHED", ownerOptions })
  const before = JSON.parse(await readFile(join(event.operationDirectory, "operation.json"), "utf8"))
  const report = await inspectGitStateCapture(request)
  assert.equal(report.status, "PUBLISHED_UNCONFIRMED"); if (report.status !== "PUBLISHED_UNCONFIRMED") return
  const result = await confirmGitStateCapture(request, report.expectedPackageDigest, { owner })
  assert.equal(result.status, "COMPLETE"); assert.notEqual(result.ownerLease?.leaseId, before.ownerLease.leaseId)
  const broken = { ...JSON.parse(await readFile(join(event.operationDirectory, "operation.json"), "utf8")), ownerLease: null }
  await writeFile(join(event.operationDirectory, "operation.json"), JSON.stringify(broken))
  await assert.rejects(inspectGitStateCapture(request), /lease publication evidence/)
})

test("an expired owner lock cannot create a completion marker", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t), owner = await openCooperativeSnapshotOwner({ controlDirectory: join(f.root, "owner"), sourceRoot: f.source,
    ownerNamespace: f.request.ownerNamespace, resourceId: "repo", initialRevision: "owner-r1" })
  const pin = (await owner.inspect()).pin
  const bounded = { ...owner, acquire: (expected: typeof pin) => owner.acquire(expected, 1200) }
  const request = { ...f.request, ownerSnapshot: pin }
  await assert.rejects(captureGitStatePackage(request, { owner: bounded, checkpoint: async event => {
    if (event.phase === "READY") await new Promise(r => setTimeout(r, 1300))
  } }), /expired|duration|deadline/)
  const result = await inspectGitStateCapture(request)
  assert.equal(result.status, "PARTIAL")
  assert.equal((await readdir(f.backup)).some(name => name.startsWith("usl-git-capture-")), false)
})
