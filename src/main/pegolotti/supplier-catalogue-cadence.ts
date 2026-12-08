import { setTimeout as delay } from 'node:timers/promises'
import type { SupplierAdapter } from './supplier-adapter'

type Catalogue = NonNullable<SupplierAdapter['catalogue']>
const inMemoryReaders = new WeakMap<Catalogue, number>()

export function registerInMemorySupplierCatalogue(catalogue: Catalogue | undefined) {
  if (catalogue) {
    inMemoryReaders.set(catalogue, (inMemoryReaders.get(catalogue) ?? 0) + 1)
  }
  return () => {
    if (catalogue) {
      const users = (inMemoryReaders.get(catalogue) ?? 1) - 1
      if (users > 0) {
        inMemoryReaders.set(catalogue, users)
      } else {
        inMemoryReaders.delete(catalogue)
      }
    }
  }
}

export async function waitForSupplierCataloguePage(catalogue: Catalogue, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!inMemoryReaders.has(catalogue)) {
    await delay(750, undefined, { signal })
  }
}
