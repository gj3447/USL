/** Linux descriptor-anchored, read-only source port. Registration paths remain host-local. */
import { constants } from "node:fs"
import { lstat, open, type FileHandle } from "node:fs/promises"
import { isAbsolute, normalize } from "node:path"
import { z } from "zod"
import { contractDigest, contractHash, contractIri, contractSnapshot, freezeContract } from "../contract-core.js"
import { fragmentSourcePinSchema, type FragmentReader, type FragmentReadContext } from "./fragment-bindings.js"

const component = (s: string) => !!s && s !== "." && s !== ".." && !/[\\\u0000-\u001f\u007f]/u.test(s)
const relativePath = z.string().min(1).max(4096).refine(p => !p.startsWith("/") && p.split("/").every(component))
const rootPath = z.string().min(1).max(4096).refine(p => isAbsolute(p) && normalize(p) === p && p !== "/" && p.slice(1).split("/").every(component))
const label = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/u).max(256)
const schema = z.strictObject({ schema: z.literal("usl-local-fragment-reader/v1"), id: contractIri.max(512), ownerNamespace: contractIri.max(512), scopeDigest: contractHash,
  roots: z.record(label, rootPath), sources: z.array(z.strictObject({ key: contractIri.max(512), pin: fragmentSourcePinSchema, workspace: label, path: relativePath })).min(1).max(128) })
const identity = (s: { dev: bigint; ino: bigint; mode: bigint }) => [s.dev, s.ino, s.mode].join(":")

export function createLocalFragmentReader(input: unknown): FragmentReader {
  if (process.platform !== "linux") throw new Error("local fragment reader requires the Linux /proc/self/fd profile")
  const config = freezeContract(schema.parse(contractSnapshot(input))), sources = new Map(config.sources.map(s => [s.key, s]))
  if (sources.size !== config.sources.length || config.sources.some(s => s.pin.ownerNamespace !== config.ownerNamespace || !Object.hasOwn(config.roots, s.workspace))) throw new Error("invalid local fragment source registration")
  for (const s of config.sources) if ((config.roots[s.workspace]!.split("/").length + s.path.split("/").length) > 128) throw new Error("local source directory depth exceeds 128")
  const descriptor = freezeContract({ id: config.id, ownerNamespace: config.ownerNamespace, digest: contractDigest(config) })
  return Object.freeze({ descriptor, readSource: async (context: FragmentReadContext, signal: AbortSignal) => {
    const selected = sources.get(context.source.key)
    if (!selected || context.ownerNamespace !== config.ownerNamespace || context.scopeDigest !== config.scopeDigest || context.readerDigest !== descriptor.digest ||
        contractDigest(context.source.pin) !== contractDigest(selected.pin) || context.maxBytes !== selected.pin.byteLength) throw new Error("source is outside the registered local reader")
    const parts = [...config.roots[selected.workspace]!.slice(1).split("/"), ...selected.path.split("/")], leaf = parts.pop()!
    const handles: FileHandle[] = [], chain: { parent: FileHandle; name: string; identity: string }[] = []
    let file: FileHandle | undefined
    try {
      signal.throwIfAborted()
      let directory = await open("/", constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); handles.push(directory)
      for (const part of parts) {
        signal.throwIfAborted(); const parent = directory
        directory = await open(`/proc/self/fd/${parent.fd}/${part}`, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
        handles.push(directory); const stat = await directory.stat({ bigint: true })
        if (!stat.isDirectory()) throw new Error("local source parent is not a directory")
        chain.push({ parent, name: part, identity: identity(stat) })
      }
      signal.throwIfAborted()
      file = await open(`/proc/self/fd/${directory.fd}/${leaf}`, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const before = await file.stat({ bigint: true })
      if (!before.isFile() || before.size > BigInt(context.maxBytes)) throw new Error("local source type or byte budget mismatch")
      const bytes = Buffer.alloc(context.maxBytes + 1); let offset = 0
      while (offset < bytes.length) {
        signal.throwIfAborted(); const part = await file.read(bytes, offset, bytes.length - offset, offset)
        if (!part.bytesRead) break; offset += part.bytesRead
      }
      signal.throwIfAborted()
      const after = await file.stat({ bigint: true }), named = await lstat(`/proc/self/fd/${directory.fd}/${leaf}`, { bigint: true })
      if (offset > context.maxBytes || BigInt(offset) !== before.size) throw new Error("local source byte length changed")
      for (const key of ["dev", "ino", "mode", "size", "mtimeNs", "ctimeNs"] as const) if (before[key] !== after[key] || after[key] !== named[key]) throw new Error("local source changed during read")
      for (const entry of chain) {
        const current = await lstat(`/proc/self/fd/${entry.parent.fd}/${entry.name}`, { bigint: true })
        if (!current.isDirectory() || current.isSymbolicLink() || identity(current) !== entry.identity) throw new Error("local source path changed during read")
      }
      signal.throwIfAborted()
      return { source: selected.pin, bytes: bytes.subarray(0, offset) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    } finally {
      await file?.close()
      for (const handle of handles.reverse()) await handle.close()
    }
  } })
}
