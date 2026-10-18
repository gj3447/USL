/** Opt-in check of HOH's portable USL binding contract; no backend or HSWM call. */
import assert from "node:assert/strict"
import { open, lstat, mkdir, realpath, writeFile } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import { test } from "node:test"
import { parseResourceBindings, resolveResourceRepresentation, type ResourceBindings } from "../src/resource-bindings.js"
import { temporary } from "./fixtures.js"

const MAX_BINDING_BYTES = 64 * 1024
const hohRoot = process.env.USL_ECOSYSTEM_HOH_ROOT
const known = [
  { resource: "repository:hoh", representation: "hoh-interface-working-copy", path: "." },
  { resource: "urn:hoh:recommendation-runtime", representation: "hoh-native-recommendation", path: "backend/ts/src/programFeed/HswmNative.ts" },
  { resource: "repository:company-backend", representation: "hoh-backend-working-copy", path: "backend" },
] as const

const directDirectory = async (value: string): Promise<string> => {
  const resolved = await realpath(value), entry = await lstat(value)
  if (!isAbsolute(value) || !entry.isDirectory() || entry.isSymbolicLink() || resolved !== resolve(value)) throw new Error("HOH root must be a direct absolute directory")
  return resolved
}

const readBoundedJson = async (path: string): Promise<unknown> => {
  const entry = await lstat(path)
  if (!entry.isFile() || entry.isSymbolicLink() || entry.size > MAX_BINDING_BYTES) throw new Error("HOH bindings must be a bounded regular file")
  const handle = await open(path, "r")
  try {
    const before = await handle.stat()
    if (!before.isFile() || before.size > MAX_BINDING_BYTES) throw new Error("HOH bindings changed before read")
    const bytes = Buffer.alloc(before.size)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    const after = await handle.stat()
    if (bytesRead !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ino !== before.ino) throw new Error("HOH bindings changed during read")
    return JSON.parse(bytes.toString("utf8"))
  } finally { await handle.close() }
}

const resolveKnown = async (bindings: ResourceBindings, root: string) => Promise.all(known.map(async ({ resource, representation, path }) => {
  const resolved = await resolveResourceRepresentation(bindings, { resource, representation }, { workspaces: { hoh: root }, hostname: "hoh-fixture" })
  assert.equal(resolved.resource, resource)
  assert.equal(resolved.representation, representation)
  assert.equal(resolved.relativePath, path)
  return resolved
}))

test("HOH portable bindings preserve stable identities after an owner-root relocation", {
  skip: process.env.USL_ECOSYSTEM_NATIVE_TEST !== "1", timeout: 10_000,
}, async t => {
  assert.ok(hohRoot, "USL_ECOSYSTEM_HOH_ROOT must name the HOH checkout")
  const sourceRoot = await directDirectory(hohRoot)
  const bindings = parseResourceBindings(await readBoundedJson(join(sourceRoot, ".usl", "resource-bindings.json")))
  assert.deepEqual(bindings.resources.map(resource => resource.id), known.map(item => item.resource))
  const source = await resolveKnown(bindings, sourceRoot)

  const relocatedRoot = await temporary(t)
  await mkdir(join(relocatedRoot, "backend", "ts", "src", "programFeed"), { recursive: true })
  await writeFile(join(relocatedRoot, "backend", "ts", "src", "programFeed", "HswmNative.ts"), "// portable test fixture only\n")
  const relocated = await resolveKnown(bindings, relocatedRoot)
  for (const [index, item] of known.entries()) {
    assert.equal(source[index]?.resource, item.resource)
    assert.equal(relocated[index]?.resource, item.resource)
    assert.equal(source[index]?.representation, relocated[index]?.representation)
    assert.equal(source[index]?.relativePath, relocated[index]?.relativePath)
    assert.equal(relocated[index]?.path, join(relocatedRoot, ...item.path.split("/").filter(Boolean)))
  }
})
