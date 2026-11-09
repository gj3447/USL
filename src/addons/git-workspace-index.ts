/** Git index wire format, not a working-tree observation or an authorization decision. */
import { createHash } from "node:crypto"
import { z } from "zod"
import { contractSnapshot, freezeContract } from "../contract-core.js"

const MAX = 4 * 1024 * 1024, decoder = new TextDecoder("utf-8", { fatal: true })
const modeSchema = z.enum(["100644", "100755", "120000", "160000", "040000"])
const stageSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])
export const gitWorkspaceIndexEntrySchema = z.strictObject({ path: z.string().min(1).max(4096), mode: modeSchema, objectId: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u),
  stage: stageSchema, assumeValid: z.boolean(), skipWorktree: z.boolean(), intentToAdd: z.boolean() })
const entrySchema = gitWorkspaceIndexEntrySchema
export type GitWorkspaceIndexEntry = Readonly<z.infer<typeof entrySchema>>
export interface GitResolveUndoEntry { readonly path: string; readonly stages: readonly { readonly stage: 1 | 2 | 3; readonly mode: "100644" | "100755" | "120000" | "160000"; readonly objectId: string }[] }
const byteOrder = (a: { path: string; stage?: number }, b: { path: string; stage?: number }) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)) || (a.stage ?? 0) - (b.stage ?? 0)
function validEntry(entry: GitWorkspaceIndexEntry, width: number) {
  const p = entry.mode === "040000" ? entry.path.slice(0, -1) : entry.path
  if (!p || p.startsWith("/") || p.includes("\0") || p.split("/").some(x => !x || x === "." || x === ".." || x.toLowerCase() === ".git") ||
      Buffer.byteLength(entry.path) > 4096 || entry.objectId.length !== width || /^0+$/u.test(entry.objectId) ||
      (entry.mode === "040000" && (!entry.path.endsWith("/") || !entry.skipWorktree || entry.stage !== 0 || entry.intentToAdd || entry.assumeValid)) ||
      (entry.intentToAdd && (entry.stage !== 0 || !["100644", "100755", "120000"].includes(entry.mode)))) throw new Error("invalid logical Git index entry")
}
function checkOrder(entries: readonly GitWorkspaceIndexEntry[]) {
  for (let i = 1; i < entries.length; i++) {
    const a = entries[i - 1]!, b = entries[i]!
    if (byteOrder(a, b) >= 0 || (a.path === b.path && (a.stage === 0 || b.stage === 0))) throw new Error("duplicate, unsorted or conflicting Git index stages")
  }
}
function parseUndo(bytes: Buffer, width: number): GitResolveUndoEntry[] {
  let at = 0; const entries: GitResolveUndoEntry[] = []
  const string = () => { const nul = bytes.indexOf(0, at); if (nul < 0) throw new Error("truncated resolve-undo record"); const s = decoder.decode(bytes.subarray(at, nul)); at = nul + 1; return s }
  while (at < bytes.length) {
    const path = string(), modes = [string(), string(), string()], stages: GitResolveUndoEntry["stages"][number][] = []
    for (const [i, mode] of modes.entries()) if (mode !== "0") {
      if (!["100644", "100755", "120000", "160000"].includes(mode) || at + width > bytes.length) throw new Error("invalid resolve-undo mode or object")
      const objectId = bytes.subarray(at, at + width).toString("hex"); at += width
      const stage = (i + 1) as 1 | 2 | 3
      validEntry({ path, mode: mode as GitWorkspaceIndexEntry["mode"], objectId, stage, assumeValid: false, skipWorktree: false, intentToAdd: false }, width * 2)
      stages.push({ stage, mode: mode as GitResolveUndoEntry["stages"][number]["mode"], objectId })
    }
    if (!stages.length || entries.some(e => e.path === path)) throw new Error("empty or duplicate resolve-undo path")
    entries.push({ path, stages })
  }
  return entries.sort(byteOrder)
}

/** Split records must be normalized with Git in an isolated reader before they are logical entries. */
export function decodeGitWorkspaceIndex(input: Uint8Array, format: "sha1" | "sha256", maxEntries = 10_000) {
  if (!["sha1", "sha256"].includes(format) || !Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100_000 || input.byteLength > MAX) throw new Error("invalid Git index budget or format")
  const bytes = Buffer.from(input), width = format === "sha1" ? 20 : 32, limit = bytes.length - width
  if (limit < 12 || bytes.subarray(0, 4).toString("ascii") !== "DIRC" || !createHash(format).update(bytes.subarray(0, limit)).digest().equals(bytes.subarray(limit))) throw new Error("Git index signature/checksum mismatch")
  const version = bytes.readUInt32BE(4), count = bytes.readUInt32BE(8)
  if (![2, 3, 4].includes(version) || count > maxEntries) throw new Error("unsupported Git index version or entry budget")
  let at = 12, previous = Buffer.alloc(0); const entries: GitWorkspaceIndexEntry[] = []
  const need = (n: number) => { if (at + n > limit) throw new Error("truncated Git index") }
  for (let i = 0; i < count; i++) {
    const start = at; need(42 + width)
    const mode = bytes.readUInt32BE(at + 24).toString(8).padStart(6, "0"), objectId = bytes.subarray(at + 40, at + 40 + width).toString("hex"), flags = bytes.readUInt16BE(at + 40 + width)
    at += 42 + width; let extended = 0
    if (flags & 0x4000) { if (version === 2) throw new Error("extended flags in v2 index"); need(2); extended = bytes.readUInt16BE(at); at += 2 }
    if (extended & ~0x6000) throw new Error("unknown extended Git index flags")
    let strip = 0
    if (version === 4) {
      need(1); let byte = bytes[at++]!; strip = byte & 127
      for (let n = 0; byte & 128; n++) { if (n > 4) throw new Error("index prefix overflow"); need(1); byte = bytes[at++]!; strip = (strip + 1) * 128 + (byte & 127) }
      if (strip > previous.length) throw new Error("index prefix exceeds previous path")
    }
    const nul = bytes.indexOf(0, at)
    if (nul < at || nul >= limit) throw new Error("unterminated index path")
    const name = version === 4 ? Buffer.concat([previous.subarray(0, previous.length - strip), bytes.subarray(at, nul)]) : bytes.subarray(at, nul)
    at = nul + 1
    if (version !== 4) { const padded = start + Math.ceil((at - start) / 8) * 8; if (padded > limit || bytes.subarray(at, padded).some(v => v !== 0)) throw new Error("invalid index padding"); at = padded }
    if ((flags & 0xfff) !== Math.min(name.length, 0xfff)) throw new Error("index name length mismatch")
    const path = decoder.decode(name)
    // Empty names exist in the split replacement list; validated after extensions.
    entries.push({ path, mode: mode as GitWorkspaceIndexEntry["mode"], objectId, stage: ((flags >> 12) & 3) as 0 | 1 | 2 | 3,
      assumeValid: !!(flags & 0x8000), skipWorktree: !!(extended & 0x4000), intentToAdd: !!(extended & 0x2000) })
    previous = name
  }
  const extensions: string[] = [], discardedCaches: string[] = []; let split = false, splitHash: string | null = null, sparse = false, resolveUndo: GitResolveUndoEntry[] = []
  while (at < limit) {
    need(8); const tag = bytes.subarray(at, at + 4).toString("ascii"), size = bytes.readUInt32BE(at + 4); at += 8; need(size)
    if (extensions.includes(tag)) throw new Error("duplicate index extension"); extensions.push(tag)
    const body = bytes.subarray(at, at + size); at += size
    if (tag === "link") { if (size < width) throw new Error("truncated split index"); split = true; const value = body.subarray(0, width).toString("hex"); splitHash = /^0+$/u.test(value) ? null : value }
    else if (tag === "sdir") { if (size) throw new Error("unknown sparse index extension"); sparse = true }
    else if (tag === "REUC") resolveUndo = parseUndo(body, width)
    else if (["TREE", "UNTR", "FSMN", "EOIE", "IEOT"].includes(tag)) discardedCaches.push(tag)
    else throw new Error("unsupported Git index extension")
  }
  if (!split) {
    for (const entry of entries) { entrySchema.parse(entry); validEntry(entry, width * 2) }
    checkOrder(entries)
    if (entries.some(e => e.mode === "040000") && !sparse) throw new Error("sparse directory lacks mandatory extension")
  }
  return freezeContract({ version: version as 2 | 3 | 4, entries, resolveUndo, split, splitHash, sparse, discardedCaches,
    rawDigest: "sha256:" + createHash("sha256").update(bytes).digest("hex") })
}

/** Rebuild logical entries with zero stat cache; never copy fsmonitor/untracked cache or host metadata. */
export function encodeGitWorkspaceIndex(entriesInput: readonly GitWorkspaceIndexEntry[], format: "sha1" | "sha256", undoInput: readonly GitResolveUndoEntry[] = []): Buffer {
  if (!["sha1", "sha256"].includes(format)) throw new Error("invalid Git object format")
  const entries = z.array(entrySchema).max(100_000).parse(contractSnapshot(entriesInput, MAX)).sort(byteOrder), width = format === "sha1" ? 20 : 32
  for (const entry of entries) validEntry(entry, width * 2)
  checkOrder(entries)
  const header = Buffer.alloc(12); header.write("DIRC"); header.writeUInt32BE(3, 4); header.writeUInt32BE(entries.length, 8)
  const parts: Buffer[] = [header]
  for (const e of entries) {
    const name = Buffer.from(e.path), extended = (e.skipWorktree ? 0x4000 : 0) | (e.intentToAdd ? 0x2000 : 0)
    const fixed = 42 + width + (extended ? 2 : 0), size = Math.ceil((fixed + name.length + 1) / 8) * 8, entry = Buffer.alloc(size)
    entry.writeUInt32BE(parseInt(e.mode, 8), 24); Buffer.from(e.objectId, "hex").copy(entry, 40)
    entry.writeUInt16BE((e.assumeValid ? 0x8000 : 0) | (extended ? 0x4000 : 0) | e.stage * 4096 | Math.min(name.length, 0xfff), 40 + width)
    if (extended) entry.writeUInt16BE(extended, 42 + width)
    name.copy(entry, fixed); parts.push(entry)
  }
  const extension = (name: string, body: Buffer) => { const header = Buffer.alloc(8); header.write(name); header.writeUInt32BE(body.length, 4); parts.push(header, body) }
  const undo = z.array(z.strictObject({ path: z.string().min(1).max(4096), stages: z.array(z.strictObject({
    stage: z.union([z.literal(1), z.literal(2), z.literal(3)]), mode: z.enum(["100644", "100755", "120000", "160000"]),
    objectId: entrySchema.shape.objectId,
  })).min(1).max(3) })).max(100_000).parse(contractSnapshot(undoInput, MAX))
  if (undo.length) {
    const bodies = [...undo].sort(byteOrder).map(row => {
      if (!row.stages.length || row.stages.some(s => ![1, 2, 3].includes(s.stage)) || new Set(row.stages.map(s => s.stage)).size !== row.stages.length) throw new Error("invalid resolve-undo stages")
      for (const item of row.stages) validEntry({ path: row.path, ...item, assumeValid: false, skipWorktree: false, intentToAdd: false }, width * 2)
      const modes = [1, 2, 3].map(stage => row.stages.find(s => s.stage === stage)?.mode ?? "0")
      return Buffer.concat([Buffer.from(row.path + "\0" + modes.join("\0") + "\0"), ...[...row.stages].sort((a, b) => a.stage - b.stage).map(s => Buffer.from(s.objectId, "hex"))])
    })
    const body = Buffer.concat(bodies); parseUndo(body, width); extension("REUC", body)
  }
  if (entries.some(e => e.mode === "040000")) extension("sdir", Buffer.alloc(0))
  const body = Buffer.concat(parts), result = Buffer.concat([body, createHash(format).update(body).digest()])
  if (result.length > MAX) throw new Error("encoded Git index exceeds byte budget")
  return result
}
