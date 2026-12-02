import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../../pegolotti-supplier-id-schema'

export const SupplierAutomationAction = z.object({
  kind: z.literal('supplier-collection'),
  supplierId: pegolottiLiveSupplierIdSchema,
  scope: z.literal('promotions').optional()
})
