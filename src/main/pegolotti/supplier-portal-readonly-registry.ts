import type { Session } from 'electron'
import type { SupplierPreviewRequestPolicy } from './supplier-portal-preview-requests'

const policies = new WeakMap<Session, Map<number, SupplierPreviewRequestPolicy>>()

export function supplierReadOnlyRequest(session: Session, id: number) {
  return policies.get(session)?.get(id)
}

export function registerSupplierReadOnlyRequest(
  session: Session,
  id: number,
  policy: SupplierPreviewRequestPolicy
): () => void {
  let entries = policies.get(session)
  if (!entries) {
    entries = new Map()
    policies.set(session, entries)
  }
  if (entries.has(id)) {
    throw new Error('supplier_readonly_page_already_registered')
  }
  entries.set(id, policy)
  return () => {
    if (entries.get(id) === policy) {
      entries.delete(id)
    }
  }
}
