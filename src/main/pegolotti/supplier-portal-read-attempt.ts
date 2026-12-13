import { AsyncLocalStorage } from 'node:async_hooks'
import { currentPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'

type ReadAttemptGuard = (retry: boolean) => void
const guards = new AsyncLocalStorage<readonly ReadAttemptGuard[]>()

export function withSupplierPortalReadAttempt<T>(guard: ReadAttemptGuard, read: () => T): T {
  return guards.run([...(guards.getStore() ?? []), guard], read)
}

export function authorizeSupplierPortalReadAttempt(retry: boolean): void {
  for (const authority of currentPegolottiDatabaseAuthority()) {
    authority()
  }
  for (const guard of guards.getStore() ?? []) {
    guard(retry)
  }
}
