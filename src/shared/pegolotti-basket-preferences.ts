import * as z from 'zod'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from './pegolotti'

export const PEGOLOTTI_BASKET_OFFER_PRICES = ['same-day-catalogue', 'live-reread'] as const
export const PEGOLOTTI_SUPPLIER_MINIMUM_SCOPES = ['order', 'category'] as const

const supplierId = z.custom<PegolottiLiveSupplierId>(isPegolottiLiveSupplierId)
const minimumScope = z.enum(PEGOLOTTI_SUPPLIER_MINIMUM_SCOPES)

export const pegolottiBasketPreferencesSchema = z.object({
  offerPrices: z.enum(PEGOLOTTI_BASKET_OFFER_PRICES).catch('same-day-catalogue'),
  minimumScopes: z.record(z.string(), minimumScope).catch({})
})

export type PegolottiBasketPreferences = z.infer<typeof pegolottiBasketPreferencesSchema>
export type PegolottiSupplierMinimumScope = z.infer<typeof minimumScope>

export const defaultPegolottiBasketPreferences: PegolottiBasketPreferences = {
  offerPrices: 'same-day-catalogue',
  minimumScopes: {}
}

export const pegolottiBasketPreferencesUpdateSchema = z.union([
  z.strictObject({
    profileId: z.string().min(1).max(128),
    offerPrices: z.enum(PEGOLOTTI_BASKET_OFFER_PRICES)
  }),
  z.strictObject({
    profileId: z.string().min(1).max(128),
    supplierId,
    minimumScope
  })
])

export type PegolottiBasketPreferencesUpdate = z.infer<
  typeof pegolottiBasketPreferencesUpdateSchema
>

export type PegolottiBasketPreferenceChange =
  | { offerPrices: PegolottiBasketPreferences['offerPrices'] }
  | { supplierId: PegolottiLiveSupplierId; minimumScope: PegolottiSupplierMinimumScope }

export type PegolottiBasketPreferencesView = PegolottiBasketPreferences & {
  /** Suppliers whose portal minimum was read for one category, with those categories. */
  categoryMinimums: Partial<Record<PegolottiLiveSupplierId, string[]>>
}

export type PegolottiBasketPreferencesApi = {
  basketPreferences(): Promise<PegolottiBasketPreferencesView>
  saveBasketPreferences(
    input: PegolottiBasketPreferencesUpdate
  ): Promise<PegolottiBasketPreferencesView>
}

export function pegolottiSupplierMinimumScope(
  preferences: Pick<PegolottiBasketPreferences, 'minimumScopes'>,
  supplier: PegolottiLiveSupplierId
): PegolottiSupplierMinimumScope {
  return preferences.minimumScopes[supplier] ?? 'order'
}
