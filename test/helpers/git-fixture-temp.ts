import { chmod, lstat, mkdtemp, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import type { TestContext } from "node:test"

const memoryScratchVariable = "STORAGE_MEMORY_TMPDIR"

const ownerUid = (): number => {
  const uid = process.getuid?.()
  if (uid === undefined) throw new Error("Git fixture memory scratch requires a POSIX uid")
  return uid
}

/** Resolves the optional managed memory-scratch root without accepting aliases or shared parents. */
export const gitFixtureParent = async (configured = process.env[memoryScratchVariable]): Promise<string> => {
  if (configured === undefined || configured === "") return realpath(tmpdir())
  if (!isAbsolute(configured) || resolve(configured) !== configured) throw new Error(`${memoryScratchVariable} must be an absolute canonical path`)
  const entry = await lstat(configured)
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error(`${memoryScratchVariable} must be a non-symlink directory`)
  const parent = await realpath(configured)
  if (parent !== configured) throw new Error(`${memoryScratchVariable} must not resolve through a symlink`)
  const metadata = await stat(parent)
  if (metadata.uid !== ownerUid() || (metadata.mode & 0o777) !== 0o700) {
    throw new Error(`${memoryScratchVariable} must be owned by this uid and mode 0700`)
  }
  return parent
}

/** Creates a disposable Git repository fixture; only an explicit managed root may use memory scratch. */
export const gitFixtureTemporary = async (t: Pick<TestContext, "after">, configured?: string): Promise<string> => {
  const selected = configured ?? process.env[memoryScratchVariable]
  const parent = await gitFixtureParent(selected)
  const directory = await mkdtemp(join(parent, "usl-git-fixture-"))
  try {
    await chmod(directory, 0o700)
    const metadata = await lstat(directory)
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || (selected !== undefined && selected !== "" && metadata.uid !== ownerUid()) || (selected !== undefined && selected !== "" && (metadata.mode & 0o777) !== 0o700)) {
      throw new Error("Git fixture scratch child did not meet its ownership contract")
    }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}
