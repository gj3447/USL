/** Lifetime locks inherited by registered subprocess adapters, never serialized into tool inputs. */
import { AsyncLocalStorage } from "node:async_hooks"

export interface ProcessLock { descriptor(): number }
const locks = new AsyncLocalStorage<readonly ProcessLock[]>()
export const inheritedProcessLocks = (): number[] => (locks.getStore() ?? []).map(lock => lock.descriptor())
export const withProcessLocks = <T>(added: readonly ProcessLock[], work: () => Promise<T>): Promise<T> => {
  const combined = [...new Set([...(locks.getStore() ?? []), ...added])]
  if (combined.length > 32) throw new Error("subprocess lifetime lock budget exceeded")
  return locks.run(combined, work)
}
