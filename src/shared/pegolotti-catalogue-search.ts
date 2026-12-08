import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_SEARCH_CATALOGUE_TOOL = 'rechercher_catalogue_fournisseur'
export const PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL = 'confier_recherche_catalogue'

export const pegolottiCatalogueFiltersSchema = z.strictObject({
  category: z.string().min(1).max(500).optional(),
  brand: z.string().min(1).max(500).optional(),
  availability: z.enum(['available', 'unavailable', 'unknown']).optional(),
  promotionOnly: z.boolean().optional(),
  promotionHistory: z.boolean().optional(),
  qualityIssuesOnly: z.boolean().optional(),
  sort: z.enum(['name', 'recent', 'price-asc', 'price-desc']).optional()
})

export const pegolottiCatalogueSearchInput = z.strictObject({
  fournisseur: pegolottiLiveSupplierIdSchema,
  produit: z.string().min(1).max(512).optional(),
  recherche: z.string().trim().min(1).max(120).optional(),
  decalage: z.number().int().min(0).max(100_000).optional(),
  limite: z.number().int().min(1).max(30).optional(),
  filtres: pegolottiCatalogueFiltersSchema.optional()
})

export type PegolottiCatalogueSearchInput = z.infer<typeof pegolottiCatalogueSearchInput>

export const pegolottiCatalogueProductCardSchema = z.strictObject({
  kind: z.literal('catalogue-product'),
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema,
  productId: pegolottiCatalogueSearchInput.shape.produit.unwrap(),
  label: z.string().trim().min(1).max(200)
})

export function catalogueProductCardMatchesCall(
  card: z.infer<typeof pegolottiCatalogueProductCardSchema>,
  tool: string,
  input: unknown
): boolean {
  const request = pegolottiCatalogueSearchInput.safeParse(input).data
  return (
    tool === PEGOLOTTI_SEARCH_CATALOGUE_TOOL &&
    request?.fournisseur === card.supplierId &&
    request.produit === card.productId
  )
}
