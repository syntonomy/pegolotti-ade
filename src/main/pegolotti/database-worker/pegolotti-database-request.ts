import { AsyncLocalStorage } from 'node:async_hooks'

export type PegolottiDatabaseRequestAuthority = {
  assertCurrent: () => void
  assertCommit: () => void
}

const request = new AsyncLocalStorage<PegolottiDatabaseRequestAuthority>()

export const currentPegolottiDatabaseRequest = () => request.getStore()

export function withPegolottiDatabaseRequest<T>(
  authority: PegolottiDatabaseRequestAuthority,
  operation: () => T
): T {
  return request.run(authority, operation)
}
