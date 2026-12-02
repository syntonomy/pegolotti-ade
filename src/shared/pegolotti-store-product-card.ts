import * as z from 'zod'

const profile = z.string().min(1).max(128)
const title = z.string().trim().min(1).max(150)

export const pegolottiStoreProductCardSchema = z.strictObject({
  kind: z.literal('store-product'),
  profileId: profile,
  productId: z.uuid(),
  label: title
})

export type PegolottiStoreProductCard = z.infer<typeof pegolottiStoreProductCardSchema>

export function pegolottiStoreProductCard(
  profileId: string,
  product: { id: string; name: string }
): PegolottiStoreProductCard {
  return { kind: 'store-product', profileId, productId: product.id, label: product.name }
}

export function storeProductCardMatchesCall(
  card: PegolottiStoreProductCard,
  tool: string,
  input: unknown
): boolean {
  if (tool === 'creer_article_magasin') {
    const name = z.object({ nom: title }).safeParse(input).data?.nom
    return name?.localeCompare(card.label, 'fr', { sensitivity: 'base' }) === 0
  }
  return (
    (tool === 'consulter_article_magasin' ||
      tool === 'comparer_offres_article_magasin' ||
      tool === 'lier_reference_article_magasin' ||
      tool === 'retirer_reference_article_magasin') &&
    z.object({ article: z.uuid() }).safeParse(input).data?.article === card.productId
  )
}
