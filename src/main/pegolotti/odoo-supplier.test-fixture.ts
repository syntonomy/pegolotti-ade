import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { buildOdooSupplierAdapter } from './odoo-supplier-adapter'
import type { OdooTransport } from './odoo-portal-read'
import { OdooSupplierSession } from './odoo-supplier-session'
import type { OdooReadProfile } from './odoo-read-profile'
import { odooTestPortal } from './odoo-portal.test-fixture'

export function createBullaysAdapter(
  transport: Omit<OdooTransport, 'odooPortal'>,
  profile?: OdooReadProfile,
  id: PegolottiLiveSupplierId = 'bullays'
) {
  return {
    ...buildOdooSupplierAdapter({ ...transport, odooPortal: odooTestPortal }, id, profile, {
      reviewPath: '/shop/checkout'
    }),
    openCataloguePreview: transport.openCataloguePreview?.bind(transport)
  }
}

export function createOdooTestSession(profileId: string) {
  return new OdooSupplierSession(profileId, 'bullays', odooTestPortal)
}
