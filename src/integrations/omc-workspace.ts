/**
 * Per-read consumer for an owner-published OMC workspace root.  It has no
 * network, registration, or mutation capability: the owner transport is
 * injected and every accepted result is a copied, bounded byte snapshot.
 */
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import * as path from "node:path"
import { z } from "zod"
import { contractDigest, contractHash, contractSnapshot, contractText, freezeContract } from "../contract-core.js"
import { parseResourceBindings, selectResourceRepresentation, type ResourceBindings, type ResourceRepresentationSelection } from "../resource-bindings.js"

export const OMC_WORKSPACE_CURRENT_SCHEMA = "omc-usl-workspace-current/v1" as const
const identifier = contractText.regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/)
const safeInteger = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const checkpoint = z.object({ stateGeneration: safeInteger, stateDigest: contractHash }).strict()
const currentSchema = z.object({
  schema: z.literal(OMC_WORKSPACE_CURRENT_SCHEMA), status: z.literal("CURRENT"),
  stateGeneration: safeInteger, stateDigest: contractHash, semanticDigest: contractHash,
  registrationDigest: contractHash, lastOperation: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).nullable(),
  operationDigest: contractHash.nullable(), workspace: identifier, resourceId: contractText,
  physicalRoot: contractText.max(4096), directoryProof: z.object({ digest: contractHash }).strict(),
  pointerGeneration: safeInteger, pointerDigest: contractHash, eventDigest: contractHash,
  provenance: z.object({ ownerImplementationDigest: contractHash }).strict(),
}).strict()
const expectationSchema = checkpoint.extend({
  exportDigest: contractHash, semanticDigest: contractHash, registrationDigest: contractHash,
  ownerImplementationDigest: contractHash, operationDigest: contractHash.nullable(), previous: checkpoint.optional(),
}).strict()

export interface OmcWorkspaceExpectation {
  readonly exportDigest: string
  readonly stateGeneration: number
  readonly stateDigest: string
  readonly semanticDigest: string
  readonly registrationDigest: string
  readonly ownerImplementationDigest: string
  readonly operationDigest: string | null
  readonly previous?: { readonly stateGeneration: number; readonly stateDigest: string }
}
export interface OmcWorkspaceFetch { readonly current: unknown; readonly expectation: OmcWorkspaceExpectation }
export interface OmcWorkspaceConsumerOptions {
  /** Trusted owner transport. USL does not discover, retry, or call a network itself. */
  readonly fetchCurrent: (signal: AbortSignal) => Promise<OmcWorkspaceFetch>
  /** Independently registered owner dataset identity; it is not a child USL ID. */
  readonly ownerResourceId: string
  readonly bindings: ResourceBindings
  readonly selection: ResourceRepresentationSelection
  /** Caller-registered physical bases; an owner current must remain below one. */
  readonly allowedRoots: readonly string[]
  readonly maxBytes?: number
  readonly timeoutMs?: number
}
export type OmcWorkspaceHoldReason =
  | "OWNER_CURRENT_UNAVAILABLE" | "OWNER_CURRENT_TIMEOUT" | "OWNER_CURRENT_INVALID" | "OWNER_CURRENT_DRIFT"
  | "CONSUMER_BUSY"
  | "OWNER_PIN_MISMATCH" | "OWNER_ROLLBACK" | "OWNER_FORK" | "RESOURCE_MISMATCH"
  | "ROOT_UNREGISTERED" | "ROOT_UNAVAILABLE" | "ROOT_SYMLINK" | "ROOT_ESCAPE"
  | "LOCAL_ENTRY_UNAVAILABLE" | "LOCAL_ENTRY_SYMLINK" | "LOCAL_ENTRY_NOT_FILE"
  | "CONTENT_EXCEEDS_BUDGET" | "CONTENT_PIN_MISMATCH"
export interface OmcWorkspaceReadPass {
  readonly status: "PASS"
  readonly resource: string
  readonly representation: string
  readonly bytes: Buffer
  readonly contentDigest: string
  readonly contentBytes: number
  readonly checkpoint: Readonly<{ stateGeneration: number; stateDigest: string; exportDigest: string; pointerGeneration: number; pointerDigest: string; eventDigest: string }>
  readonly consistency: "READ_ONLY_NON_ATOMIC"
}
export interface OmcWorkspaceReadHold { readonly status: "HOLD"; readonly reason: OmcWorkspaceHoldReason }
export type OmcWorkspaceReadResult = OmcWorkspaceReadPass | OmcWorkspaceReadHold

const MAX_BYTES = 16 * 1024 * 1024
const MAX_PENDING_READS = 8
const digest = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`
const beneath = (base: string, candidate: string) => {
  const relative = path.relative(base, candidate)
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
}
const hold = (reason: OmcWorkspaceHoldReason): OmcWorkspaceReadHold => freezeContract({ status: "HOLD" as const, reason })
interface FileIdentity { readonly dev: number; readonly ino: number }
interface LocatedFile { readonly file: string; readonly root: FileIdentity }
const sameIdentity = (left: FileIdentity, right: FileIdentity) => left.dev === right.dev && left.ino === right.ino

const parseFetch = (input: OmcWorkspaceFetch) => {
  const value = contractSnapshot(input)
  const current = currentSchema.parse(value.current)
  const expected = expectationSchema.parse(value.expectation)
  if (contractDigest(current) !== expected.exportDigest) throw new Error("OWNER_PIN_MISMATCH")
  for (const key of ["stateGeneration", "stateDigest", "semanticDigest", "registrationDigest", "operationDigest"] as const) {
    if (current[key] !== expected[key]) throw new Error("OWNER_PIN_MISMATCH")
  }
  if (current.provenance.ownerImplementationDigest !== expected.ownerImplementationDigest) throw new Error("OWNER_PIN_MISMATCH")
  if (current.stateGeneration === 0 ? current.lastOperation !== null || current.operationDigest !== null
    : current.lastOperation === null || current.operationDigest === null) throw new Error("OWNER_CURRENT_INVALID")
  if (expected.previous !== undefined) {
    if (current.stateGeneration < expected.previous.stateGeneration) throw new Error("OWNER_ROLLBACK")
    if (current.stateGeneration === expected.previous.stateGeneration && current.stateDigest !== expected.previous.stateDigest) throw new Error("OWNER_FORK")
  }
  return freezeContract({ current, expected })
}

const stableOwnerView = (value: ReturnType<typeof parseFetch>) => contractDigest({ current: value.current, expectation: value.expected })
const mappedReason = (error: unknown): OmcWorkspaceHoldReason => {
  const message = error instanceof Error ? error.message : ""
  if ((["OWNER_PIN_MISMATCH", "OWNER_ROLLBACK", "OWNER_FORK", "OWNER_CURRENT_INVALID", "ROOT_UNREGISTERED", "ROOT_SYMLINK", "ROOT_ESCAPE", "LOCAL_ENTRY_SYMLINK", "LOCAL_ENTRY_NOT_FILE", "LOCAL_ENTRY_UNAVAILABLE"] as string[]).includes(message)) return message as OmcWorkspaceHoldReason
  return "OWNER_CURRENT_INVALID"
}

/** A registered base itself, and every ancestor used to reach it, must be physical. */
const physicalDirectory = async (value: string): Promise<string> => {
  const absolute = path.resolve(value), parsed = path.parse(absolute)
  let cursor = parsed.root
  const rootInfo = await lstat(cursor)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("ROOT_SYMLINK")
  for (const component of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, component)
    const info = await lstat(cursor)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("ROOT_SYMLINK")
  }
  const canonical = await realpath(absolute)
  if (canonical !== absolute) throw new Error("ROOT_SYMLINK")
  return canonical
}
/** Reject every symlink between a caller base and the selected closed file. */
const locateFile = async (bases: readonly string[], physicalRoot: string, relativeFile: string): Promise<LocatedFile> => {
  if (!path.isAbsolute(physicalRoot)) throw new Error("ROOT_UNREGISTERED")
  const requested = path.resolve(physicalRoot)
  let rejectedSymlinkBase = false
  for (const rawBase of bases) {
    if (!path.isAbsolute(rawBase)) continue
    let base: string
    try { base = await physicalDirectory(rawBase) } catch (error) {
      if (error instanceof Error && error.message === "ROOT_SYMLINK") rejectedSymlinkBase = true
      continue
    }
    if (!beneath(base, requested)) continue
    const components = path.relative(base, requested).split(path.sep).filter(Boolean)
    let cursor = base
    try {
      for (const component of components) {
        cursor = path.join(cursor, component)
        const info = await lstat(cursor)
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("ROOT_SYMLINK")
      }
      const root = await realpath(requested)
      if (!beneath(base, root)) throw new Error("ROOT_ESCAPE")
      const rootInfo = await lstat(root)
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("ROOT_SYMLINK")
      let target = root
      for (const component of relativeFile.split("/")) {
        target = path.join(target, component)
        const info = await lstat(target)
        if (info.isSymbolicLink()) throw new Error("LOCAL_ENTRY_SYMLINK")
      }
      const targetInfo = await lstat(target)
      if (!targetInfo.isFile()) throw new Error("LOCAL_ENTRY_NOT_FILE")
      const canonicalTarget = await realpath(target)
      if (!beneath(root, canonicalTarget)) throw new Error("ROOT_ESCAPE")
      return { file: canonicalTarget, root: { dev: rootInfo.dev, ino: rootInfo.ino } }
    } catch (error) {
      const reason = error instanceof Error ? error.message : ""
      if ((["ROOT_SYMLINK", "ROOT_ESCAPE", "LOCAL_ENTRY_SYMLINK", "LOCAL_ENTRY_NOT_FILE"] as string[]).includes(reason)) throw error
      throw new Error("LOCAL_ENTRY_UNAVAILABLE")
    }
  }
  throw new Error(rejectedSymlinkBase ? "ROOT_SYMLINK" : "ROOT_UNREGISTERED")
}

/**
 * Open the final pathname without following it. O_NONBLOCK prevents a FIFO
 * swap from blocking open; descriptor stat makes a non-regular target fail.
 * Parent replacement races remain observable but not atomically preventable.
 */
const readClosedFile = async (file: string, maxBytes: number): Promise<{ readonly bytes: Buffer; readonly identity: FileIdentity }> => {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error("LOCAL_ENTRY_NOT_FILE")
    const chunks: Buffer[] = []
    let total = 0
    while (total <= maxBytes) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1 - total))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total)
      if (bytesRead === 0) break
      chunks.push(buffer.subarray(0, bytesRead)); total += bytesRead
    }
    if (total > maxBytes) throw new Error("CONTENT_EXCEEDS_BUDGET")
    return { bytes: Buffer.concat(chunks, total), identity: { dev: info.dev, ino: info.ino } }
  } finally { await handle.close() }
}

const ownerFetch = async (fetchCurrent: OmcWorkspaceConsumerOptions["fetchCurrent"], timeoutMs: number): Promise<OmcWorkspaceFetch> => {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<OmcWorkspaceFetch>((resolve, reject) => {
      let settled = false
      const settle = (fn: () => void) => { if (!settled) { settled = true; fn() } }
      timer = setTimeout(() => { controller.abort(); settle(() => reject(new Error("OWNER_CURRENT_TIMEOUT"))) }, timeoutMs)
      Promise.resolve(fetchCurrent(controller.signal)).then(value => settle(() => resolve(value)), error => settle(() => reject(error)))
    })
  } finally { if (timer !== undefined) clearTimeout(timer) }
}

/**
 * A serialized per-read consumer. The owner transport must independently pin
 * each returned current document. On a HOLD no previous bytes are returned.
 * A timed-out transport keeps its slot until its promise actually settles.
 * Ignoring cancellation therefore holds later reads instead of accumulating work.
 */
export const createOmcWorkspaceConsumer = (input: OmcWorkspaceConsumerOptions) => {
  if (typeof input.fetchCurrent !== "function") throw new Error("fetchCurrent must be a function")
  const ownerTransport = input.fetchCurrent
  let ownerCallPending = false
  const fetchCurrent: OmcWorkspaceConsumerOptions["fetchCurrent"] = signal => {
    ownerCallPending = true
    return Promise.resolve().then(() => ownerTransport(signal)).finally(() => { ownerCallPending = false })
  }
  const options = contractSnapshot({ bindings: input.bindings, selection: input.selection, allowedRoots: input.allowedRoots,
    ownerResourceId: input.ownerResourceId, ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }) }) as Omit<OmcWorkspaceConsumerOptions, "fetchCurrent">
  const bindings = parseResourceBindings(options.bindings)
  const rawSelection = contractSnapshot(options.selection)
  const selectionRecord = rawSelection as unknown as Record<string, unknown>
  if (rawSelection === null || typeof rawSelection !== "object" || Array.isArray(rawSelection) ||
    Object.keys(selectionRecord).some(key => key !== "resource" && key !== "representation") ||
    typeof selectionRecord.representation !== "string") throw new Error("OMC workspace consumer requires an explicit representation selection")
  const selected = selectResourceRepresentation(bindings, rawSelection as ResourceRepresentationSelection)
  const representation = selected.representation
  if (representation.kind !== "workspace" || representation.digest === undefined) throw new Error("OMC workspace consumer requires a pinned workspace representation")
  const bases = Array.isArray(options.allowedRoots) ? options.allowedRoots.map(root => typeof root === "string" ? root : "") : []
  if (bases.length === 0 || bases.some(root => !path.isAbsolute(root))) throw new Error("allowedRoots requires nonempty absolute caller roots")
  const maxBytes = options.maxBytes === undefined ? MAX_BYTES : options.maxBytes
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_BYTES) throw new Error(`maxBytes must be a safe integer from 1 to ${MAX_BYTES}`)
  const timeoutMs = options.timeoutMs === undefined ? 15_000 : options.timeoutMs
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw new Error("timeoutMs must be a safe integer from 1 to 60000")
  const ownerResourceId = contractText.parse(options.ownerResourceId)
  let accepted: Readonly<{ stateGeneration: number; stateDigest: string }> | undefined
  let tail: Promise<void> = Promise.resolve()
  let pending = 0

  const one = async (): Promise<OmcWorkspaceReadResult> => {
    if (ownerCallPending) return hold("CONSUMER_BUSY")
    let before: ReturnType<typeof parseFetch>
    try { before = parseFetch(await ownerFetch(fetchCurrent, timeoutMs)) } catch (error) {
      const message = error instanceof Error ? error.message : ""
      if (message === "OWNER_CURRENT_TIMEOUT") return hold("OWNER_CURRENT_TIMEOUT")
      return hold(message === "OWNER_PIN_MISMATCH" || message === "OWNER_ROLLBACK" || message === "OWNER_FORK" || message === "OWNER_CURRENT_INVALID" ? mappedReason(error) : "OWNER_CURRENT_UNAVAILABLE")
    }
    if (before.current.workspace !== representation.workspace || before.current.resourceId !== ownerResourceId) return hold("RESOURCE_MISMATCH")
    if (accepted !== undefined) {
      if (before.current.stateGeneration < accepted.stateGeneration) return hold("OWNER_ROLLBACK")
      if (before.current.stateGeneration === accepted.stateGeneration && before.current.stateDigest !== accepted.stateDigest) return hold("OWNER_FORK")
    }
    let located: LocatedFile
    try { located = await locateFile(bases, before.current.physicalRoot, representation.path) }
    catch (error) { return hold(mappedReason(error)) }
    let read: Awaited<ReturnType<typeof readClosedFile>>
    try { read = await readClosedFile(located.file, maxBytes) }
    catch (error) {
      const message = error instanceof Error ? error.message : ""
      return hold(message === "CONTENT_EXCEEDS_BUDGET" ? "CONTENT_EXCEEDS_BUDGET" : message === "LOCAL_ENTRY_NOT_FILE" ? "LOCAL_ENTRY_NOT_FILE" : "LOCAL_ENTRY_UNAVAILABLE")
    }
    if (digest(read.bytes) !== representation.digest) return hold("CONTENT_PIN_MISMATCH")
    // Revalidate root and final entry identities before releasing copied bytes.
    try {
      const afterPath = await locateFile(bases, before.current.physicalRoot, representation.path)
      const afterInfo = await lstat(afterPath.file)
      if (afterPath.file !== located.file || !sameIdentity(afterPath.root, located.root) || !afterInfo.isFile() || afterInfo.isSymbolicLink() || !sameIdentity({ dev: afterInfo.dev, ino: afterInfo.ino }, read.identity)) return hold("LOCAL_ENTRY_UNAVAILABLE")
    }
    catch (error) { return hold(mappedReason(error)) }
    let after: ReturnType<typeof parseFetch>
    try { after = parseFetch(await ownerFetch(fetchCurrent, timeoutMs)) } catch (error) {
      return hold(error instanceof Error && error.message === "OWNER_CURRENT_TIMEOUT" ? "OWNER_CURRENT_TIMEOUT" : "OWNER_CURRENT_UNAVAILABLE")
    }
    if (stableOwnerView(before) !== stableOwnerView(after)) return hold("OWNER_CURRENT_DRIFT")
    accepted = freezeContract({ stateGeneration: before.current.stateGeneration, stateDigest: before.current.stateDigest })
    // Buffer cannot be Object.freeze()'d in Node. It is freshly copied and no
    // internal reference survives; callers own this returned snapshot.
    return Object.freeze({ status: "PASS" as const, resource: selected.resource.id, representation: selected.representation.id,
      bytes: Buffer.from(read.bytes), contentDigest: digest(read.bytes), contentBytes: read.bytes.byteLength,
      checkpoint: freezeContract({ stateGeneration: before.current.stateGeneration, stateDigest: before.current.stateDigest, exportDigest: before.expected.exportDigest,
        pointerGeneration: before.current.pointerGeneration, pointerDigest: before.current.pointerDigest, eventDigest: before.current.eventDigest }),
      consistency: "READ_ONLY_NON_ATOMIC" as const })
  }
  return freezeContract({ read: (): Promise<OmcWorkspaceReadResult> => {
    if (pending >= MAX_PENDING_READS) return Promise.resolve(hold("CONSUMER_BUSY"))
    pending++
    const result = tail.then(one, one)
    tail = result.then(() => undefined, () => undefined)
    return result.finally(() => { pending-- })
  } })
}
