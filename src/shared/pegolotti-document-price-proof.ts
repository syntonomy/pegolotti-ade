import * as z from 'zod'
import type { PegolottiDocumentPriceAnchor } from './pegolotti'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_DOCUMENT_PRICE_HISTORY_TOOL = 'historique_prix_document_fournisseur'

export const pegolottiDocumentPriceAnchorSchema = z.object({
  source: z.enum(['order', 'invoice']),
  documentId: z.string().min(1).max(128),
  line: z.int().positive()
}) satisfies z.ZodType<PegolottiDocumentPriceAnchor>

export const pegolottiDocumentPriceFocusSchema = pegolottiDocumentPriceAnchorSchema.extend({
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema
})
