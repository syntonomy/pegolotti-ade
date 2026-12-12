import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierIdentity } from './supplier-adapter'

export function invoiceParserVersion(supplierId: PegolottiLiveSupplierId): number {
  return supplierId === 'metro' ? 7 : supplierId.startsWith('connector-') ? 6 : 5
}

export function invoiceParserProfile(supplier?: SupplierIdentity): string | null {
  return supplier?.invoiceLineHeaders?.length ? JSON.stringify(supplier.invoiceLineHeaders) : null
}
