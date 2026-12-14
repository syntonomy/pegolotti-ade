import type {
  PegolottiBasketLine,
  PegolottiBasketResult,
  PegolottiBasketSupplierQuote
} from './pegolotti-basket'
import type { PegolottiStoreProduct } from './pegolotti-restaurant-store'

export const PEGOLOTTI_DEMO_SUPPLIERS = [
  'grossiste-alpha',
  'grossiste-beta',
  'grossiste-gamma'
] as const
type DemoSupplierId = (typeof PEGOLOTTI_DEMO_SUPPLIERS)[number]

export const PEGOLOTTI_DEMO_PRODUCTS: readonly (PegolottiStoreProduct & {
  suggestedQuantity: number
})[] = (
  [
    {
      id: '11111111-1111-4111-8111-000000000001',
      name: 'Frites surgelées 6/6',
      unit: 'kg',
      suggestedQuantity: 10
    },
    {
      id: '11111111-1111-4111-8111-000000000002',
      name: 'Huile de tournesol',
      unit: 'l',
      suggestedQuantity: 10
    },
    {
      id: '11111111-1111-4111-8111-000000000003',
      name: 'Barquettes à frites',
      unit: 'piece',
      suggestedQuantity: 200
    }
  ] as const
).map((product) => ({
  ...product,
  createdAt: '2026-01-01T00:00:00.000Z',
  hasSupplierReference: true
}))

export type PegolottiDemoBasketNeed = { productId: string; quantity: number }

export type PegolottiDemoBasketCart = {
  supplierId: DemoSupplierId
  quote: PegolottiBasketSupplierQuote | null
  lines: PegolottiBasketLine[]
}

export type PegolottiDemoBasketApi = {
  calculateDemoBasket(input: {
    profileId: string
    needs: PegolottiDemoBasketNeed[]
  }): Promise<PegolottiBasketResult>
  fillDemoBasketCarts(input: {
    profileId: string
    planId: string
  }): Promise<PegolottiDemoBasketCart[]>
}
