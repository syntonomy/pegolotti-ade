import { AsyncLocalStorage } from 'node:async_hooks'

type Authority = () => void
const authority = new AsyncLocalStorage<readonly Authority[]>()

export function withPegolottiDatabaseAuthority<T>(guard: Authority, work: () => T): T {
  return authority.run([...currentPegolottiDatabaseAuthority(), guard], work)
}

export function withoutPegolottiDatabaseAuthority<T>(work: () => T): T {
  return authority.run([], work)
}

export function currentPegolottiDatabaseAuthority(): readonly Authority[] {
  return authority.getStore() ?? []
}
