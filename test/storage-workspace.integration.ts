/** Opt-in readback of an explicitly registered, already relocated owner canary. */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { lstat, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import { observeNativeBinding } from "../src/addons/native-observation.js"
import { parseResourceBindings } from "../src/resource-bindings.js"

const run = promisify(execFile)
const hash = (bytes: string | Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`
const enabled = process.env.USL_STORAGE_WORKSPACE_NATIVE_TEST === "1"

test("native storage cutover publishes a workspace consumed automatically without following the old symlink", {
  skip: !enabled, timeout: 45_000,
}, async t => {
  const configPath = process.env.USL_STORAGE_WORKSPACE_CONFIG
  const omcRoot = process.env.USL_ECOSYSTEM_OMC_ROOT
  const expectedDigest = process.env.USL_STORAGE_WORKSPACE_CONTENT_DIGEST
  assert.ok(configPath && omcRoot && expectedDigest, "explicit private owner registration and independent content pin required")
  assert.match(expectedDigest, /^sha256:[a-f0-9]{64}$/)
  const rawConfig = await readFile(configPath)
  const config = JSON.parse(rawConfig.toString("utf8"))
  const rawRegistration = await readFile(config.read.registration)
  assert.equal(hash(rawRegistration), config.read.registrationDigest)
  const registration = JSON.parse(rawRegistration.toString("utf8"))
  const bindings = parseResourceBindings(registration.bindings)
  const pointer = JSON.parse(await readFile(config.currentPointer, "utf8"))
  const eventPath = resolve(config.outboxRoot, pointer.eventFile)
  assert.equal(dirname(eventPath), join(resolve(config.outboxRoot), "placement-outbox"))
  const event = JSON.parse(await readFile(eventPath, "utf8"))
  assert.equal(event.workspace, config.workspace)
  assert.equal(event.mapping.kind, "workspace-root")
  assert.ok((await lstat(event.mapping.logicalRoot)).isSymbolicLink())
  const old = await observeNativeBinding(bindings, registration.selection, {
    workspaces: { [config.workspace]: event.mapping.logicalRoot }, maxBytes: registration.maxBytes,
  })
  assert.equal(old.status, "HOLD", "the compatibility symlink must not bypass native observation")

  const argv = ["--import", "tsx", join(omcRoot, "scripts/workspace_placement_read.mjs"), "--config", configPath]
  const observations = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await run(process.execPath, argv, { timeout: 18_000, maxBuffer: 64 * 1024,
      env: { PATH: "/usr/bin:/bin", TSX_DISABLE_CACHE: "1" } })
    assert.equal(result.stderr, "")
    const value = JSON.parse(result.stdout)
    assert.equal(value.status, "PASS", result.stdout)
    assert.equal(value.resource, registration.selection.resource)
    assert.equal(value.representation, registration.selection.representation)
    assert.equal(value.contentDigest, expectedDigest)
    assert.ok(value.contentBytes > 0 && value.contentBytes <= registration.maxBytes)
    assert.equal(value.consistency, "READ_ONLY_NON_ATOMIC")
    assert.equal(value.path, undefined, "a durable raw path must not replace a checked read")
    observations.push({ stdout: result.stdout, stderr: result.stderr, output: value })
  }
  assert.deepEqual(observations[0]!.output.checkpoint, observations[1]!.output.checkpoint, "same owner event must be idempotent")
  assert.deepEqual(await readFile(configPath), rawConfig)
  assert.deepEqual(await readFile(config.read.registration), rawRegistration)
  const proof = { schema: "usl-native-storage-workspace-readback/v1", observedAt: new Date().toISOString(),
    scope: "ALREADY_RELOCATED_PRIVATE_CANARY_ONLY", configDigest: hash(rawConfig), registrationDigest: hash(rawRegistration),
    expectedDigest, oldCompatibilityPathStatus: old.status, sameConfigAndRegistration: true, observations }
  const proofBytes = JSON.stringify(proof, null, 2) + "\n"
  const proofDigest = hash(proofBytes)
  await writeFile(join(dirname(configPath), `usl-readback-${proofDigest.slice(7)}.json`), proofBytes, { mode: 0o600, flag: "wx" })
  t.diagnostic(`immutable readback evidence: ${proofDigest}`)
})
