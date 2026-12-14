import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiInvoiceOrderDecisionCommand } from '../../shared/pegolotti-invoice-order-decision'
import type {
  PegolottiInvoiceRelationCommand,
  PegolottiInvoiceRelationPreviewRequest,
  PegolottiInvoiceRelationTargets
} from '../../shared/pegolotti-invoice-relations'
import type Database from '../sqlite/sync-database'
import { confirmOrderInvoiceDecision, previewOrderInvoiceDecision } from './order-invoice-proof'
import { readSupplierInvoiceRelationTargets } from './supplier-invoice-relation-targets'
import { readSupplierInvoiceDocumentaryNet } from './supplier-invoice-documentary-net'
import {
  confirmSupplierInvoiceRelation,
  previewSupplierInvoiceRelation
} from './supplier-invoice-relations'

export function supplierInvoiceRelationStore(
  withDatabase: <T>(operation: (db: Database) => T) => T,
  isConfigured: (supplierId: PegolottiLiveSupplierId) => boolean
) {
  function assertConfigured(supplierId: PegolottiLiveSupplierId) {
    if (!isConfigured(supplierId)) {
      throw new Error('Ce fournisseur n’est plus disponible.')
    }
  }

  return {
    orderReview(supplierId: PegolottiLiveSupplierId, invoiceId: string) {
      assertConfigured(supplierId)
      return withDatabase((db) => previewOrderInvoiceDecision(db, supplierId, invoiceId))
    },
    confirmOrder(command: Omit<PegolottiInvoiceOrderDecisionCommand, 'profileId'>) {
      assertConfigured(command.supplierId)
      return withDatabase((db) => confirmOrderInvoiceDecision(db, command))
    },
    documentaryNet(supplierId: PegolottiLiveSupplierId, invoiceId: string) {
      assertConfigured(supplierId)
      return withDatabase((db) => readSupplierInvoiceDocumentaryNet(db, supplierId, invoiceId))
    },
    targets(request: Omit<PegolottiInvoiceRelationTargets, 'profileId'>) {
      assertConfigured(request.supplierId)
      return withDatabase((db) => readSupplierInvoiceRelationTargets(db, request))
    },
    preview(request: Omit<PegolottiInvoiceRelationPreviewRequest, 'profileId'>) {
      assertConfigured(request.supplierId)
      return withDatabase((db) => previewSupplierInvoiceRelation(db, request))
    },
    confirm(
      command: Omit<PegolottiInvoiceRelationCommand, 'profileId' | 'invoiceId' | 'targetId'>
    ) {
      assertConfigured(command.supplierId)
      return withDatabase((db) => confirmSupplierInvoiceRelation(db, command))
    }
  }
}
