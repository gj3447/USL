import type { Readable } from "node:stream"
import { readBytesBounded } from "./bounded-read.js"

export const MAX_CORE_SOURCE_BYTES = 1024 * 1024
export const DEFAULT_STDIN_TIMEOUT_MS = 15_000
export const MAX_STDIN_TIMEOUT_MS = 60_000
const decode = (bytes: Uint8Array, label: string): string => {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) }
  catch { throw new Error(`${label}: source must be valid UTF-8`) }
}

/** Pause and release the stream on every exit; never parse unbounded input. */
export const readStdinSource = (stream: Readable, timeoutMs = DEFAULT_STDIN_TIMEOUT_MS, maxBytes = MAX_CORE_SOURCE_BYTES): Promise<string> => {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_STDIN_TIMEOUT_MS) return Promise.reject(new Error("stdin timeout is outside bounds"))
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > MAX_CORE_SOURCE_BYTES) return Promise.reject(new Error("stdin source budget is outside bounds"))
  if (stream.readableEncoding !== null) return Promise.reject(new Error("<stdin>: byte stream required for UTF-8 validation"))
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0, finished = false
    const finish = (error?: Error) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      stream.off("data", data); stream.off("end", end); stream.off("error", failed); stream.off("close", closed)
      stream.pause(); stream.destroy()
      if (error) { reject(error); return }
      try { resolve(decode(Buffer.concat(chunks, size), "<stdin>")) } catch (failure) { reject(failure) }
    }
    const data = (chunk: Buffer) => {
      size += chunk.byteLength
      if (size > maxBytes) { finish(new Error(`<stdin>: source exceeds maxInputBytes=${maxBytes}`)); return }
      chunks.push(chunk)
    }
    const end = () => finish()
    const failed = (error: Error) => finish(new Error(`<stdin>: ${error.message}`))
    const closed = () => finish(new Error("<stdin>: input closed before EOF"))
    const timer = setTimeout(() => finish(new Error(`<stdin>: input deadline exceeded (${timeoutMs} ms)`)), timeoutMs)
    stream.on("data", data); stream.once("end", end); stream.once("error", failed); stream.once("close", closed)
    if (stream.readableEnded) end()
    else if (stream.destroyed) closed()
  })
}

export const readCoreSource = async (path: string, stdinTimeoutMs = DEFAULT_STDIN_TIMEOUT_MS): Promise<string> =>
  path === "-" ? readStdinSource(process.stdin, stdinTimeoutMs)
    : decode(await readBytesBounded(path, MAX_CORE_SOURCE_BYTES), path)
