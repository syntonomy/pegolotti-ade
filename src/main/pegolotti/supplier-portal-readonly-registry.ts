import type { Session } from 'electron'
import type { SupplierPreviewRequestPolicy } from './supplier-portal-preview-requests'

function windowRequestRegistry<T>(duplicate: string) {
  const policies = new WeakMap<Session, Map<number, T>>()
  return {
    get: (session: Session, id: number): T | undefined => policies.get(session)?.get(id),
    register(session: Session, id: number, policy: T): () => void {
      let entries = policies.get(session)
      if (!entries) {
        entries = new Map()
        policies.set(session, entries)
      }
      if (entries.has(id)) {
        throw new Error(duplicate)
      }
      entries.set(id, policy)
      return () => {
        if (entries.get(id) === policy) {
          entries.delete(id)
        }
      }
    }
  }
}

const readOnly = windowRequestRegistry<SupplierPreviewRequestPolicy>(
  'supplier_readonly_page_already_registered'
)

export const supplierReadOnlyRequest = readOnly.get
export const registerSupplierReadOnlyRequest = readOnly.register

export type SupplierHandoffRequestPolicy = (
  details: Electron.OnBeforeRequestListenerDetails
) => boolean

// Keyed by partition, so a relay keeps its allowance whichever session configured the partition.
const handoffs = windowRequestRegistry<SupplierHandoffRequestPolicy>(
  'supplier_handoff_window_already_registered'
)

export const supplierHandoffRequest = handoffs.get
export const registerSupplierHandoffRequest = handoffs.register
