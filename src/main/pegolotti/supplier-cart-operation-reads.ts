import { AsyncLocalStorage } from 'node:async_hooks'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

const accountValidMs = 5 * 60_000

type Operation = {
  supplierId?: PegolottiLiveSupplierId
  key?: string
  pages: Map<string, Promise<unknown>>
}

// A cart operation reads each portal page once until it writes, as the supplier's own site does.
const operations = new AsyncLocalStorage<Operation>()
const accounts = new Map<PegolottiLiveSupplierId, { key: string; at: number }>()

export async function withSupplierCartOperationReads<T>(work: () => Promise<T>): Promise<T> {
  if (operations.getStore()) {
    return work()
  }
  const operation: Operation = { pages: new Map() }
  try {
    return await operations.run(operation, work)
  } catch (error) {
    // A closed or switched portal session fails its page reads: the next operation asks again.
    if (operation.supplierId) {
      accounts.delete(operation.supplierId)
    }
    throw error
  }
}

export function isCartAccountChecked(
  supplierId: PegolottiLiveSupplierId,
  expected: string
): boolean {
  const operation = operations.getStore()
  return operation?.supplierId === supplierId && operation.key === expected
}

// Within an operation the portal is asked once; between operations the bound account answers.
export function supplierCartAccountReader<S extends { id: PegolottiLiveSupplierId }>(
  verify: (supplier: S) => Promise<string>,
  bound?: (id: PegolottiLiveSupplierId) => unknown
) {
  return async (supplier: S): Promise<string> => {
    const operation = operations.getStore()
    if (!operation) {
      return verify(supplier)
    }
    if (operation.supplierId === supplier.id && operation.key !== undefined) {
      return operation.key
    }
    const known = accounts.get(supplier.id)
    const remembered =
      bound &&
      known &&
      Date.now() - known.at < accountValidMs &&
      (await bound(supplier.id)) === known.key
    const key = remembered ? known.key : await verify(supplier)
    if (!remembered) {
      accounts.set(supplier.id, { key, at: Date.now() })
    }
    operation.supplierId = supplier.id
    operation.key = key
    return key
  }
}

export function readCartOperationPage<T>(path: string, read: () => Promise<T>): Promise<T> {
  const pages = operations.getStore()?.pages
  if (!pages) {
    return read()
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one path has one reader, which stored this page.
  const known = pages.get(path) as Promise<T> | undefined
  if (known) {
    return known
  }
  const page = read()
  pages.set(path, page)
  page.catch(() => pages.delete(path))
  return page
}

export function endSupplierCartOperationPages(): void {
  operations.getStore()?.pages.clear()
}
