import { AsyncLocalStorage } from 'node:async_hooks'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

// One cart operation asks the portal for its account once, then again just before it writes.
const checks = new AsyncLocalStorage<{ supplierId?: PegolottiLiveSupplierId; key?: string }>()

export function withSupplierCartAccountCheck<T>(work: () => T): T {
  return checks.getStore() ? work() : checks.run({}, work)
}

export function isSupplierCartAccountChecked(
  supplierId: PegolottiLiveSupplierId,
  expected: string
): boolean {
  const check = checks.getStore()
  return check?.supplierId === supplierId && check.key === expected
}

export async function readSupplierCartAccount(
  supplierId: PegolottiLiveSupplierId,
  read: () => Promise<string>,
  fresh = false
): Promise<string> {
  const check = checks.getStore()
  if (!fresh && check?.supplierId === supplierId && check.key !== undefined) {
    return check.key
  }
  if (check) {
    check.key = undefined
  }
  const key = await read()
  if (check) {
    check.supplierId = supplierId
    check.key = key
  }
  return key
}
