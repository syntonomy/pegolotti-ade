import * as z from 'zod'
import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiBasketInput, PegolottiBasketResult } from './pegolotti-basket'
import type { PegolottiSupplierCart } from './pegolotti-catalogue'

export const pegolottiBasketCartReviewRequestSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  planId: z.uuid()
})

export const pegolottiBasketCartConfirmationSchema = pegolottiBasketCartReviewRequestSchema.extend({
  confirmationId: z.uuid()
})

export type PegolottiBasketCartReviewRequest = z.infer<
  typeof pegolottiBasketCartReviewRequestSchema
>
export type PegolottiBasketCartConfirmation = z.infer<typeof pegolottiBasketCartConfirmationSchema>

export type PegolottiBasketCartReview = {
  suppliers: {
    supplierId: PegolottiLiveSupplierId
    supplierName: string
    establishment?: string
    existing: PegolottiSupplierCart | null
    targets: {
      name: string
      supplierProductId: string
      reference?: string | null
      variant?: string | null
      currentPacks: number | null
      plannedPacks: number
      issue?: string
    }[]
    issue?: string
  }[]
  confirmation?: { id: string; expiresAt: number }
}

export type PegolottiBasketCartApplication = {
  status: 'completed' | 'blocked' | 'partial'
  confirmed: { supplierId: PegolottiLiveSupplierId; supplierProductId: string; packs: number }[]
  supplierId?: PegolottiLiveSupplierId
  issue?: string
}

export const PEGOLOTTI_BASKET_CART_ACTIVITY_CHANNEL = 'pegolotti:basketCartActivity'
export const PEGOLOTTI_BASKET_CART_ACTIVITY_CHANGED = 'pegolotti:basketCartActivityChanged'

export type PegolottiBasketCartStep = {
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  operation: 'read-cart' | 'update-cart'
  productName?: string
}

export type PegolottiBasketCartActivity = {
  phase: 'running' | PegolottiBasketCartApplication['status']
  observedAt?: number
  receiptId?: string
  targets: number
  supplierId?: PegolottiLiveSupplierId
  currentStep?: PegolottiBasketCartStep
  issue?: string
  verified: {
    supplierId: PegolottiLiveSupplierId
    supplierProductId: string
    supplierName: string
    name: string
    packs: number
  }[]
}

export type PegolottiBasketCartActivityUpdate = {
  profileId: string
  activity: PegolottiBasketCartActivity | null
}

export type PegolottiBasketDraftState = PegolottiBasketInput & {
  revision: string
  cartResume?: {
    result: Extract<PegolottiBasketResult, { lines: unknown }>
    application: PegolottiBasketCartApplication | null
  }
}
