import type { Element } from 'hast'
import type { PegolottiSupplierOrderRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import { attribute } from './supplier-html'

const checkoutValidation =
  /\b(?:valider|passer|poursuivre)\s+(?:(?:votre|la|une)\s+)?(?:commande|panier)\b|\b(?:place|complete|submit)\s+(?:(?:your|an?)\s+)?order\b/iu
const freeDelivery =
  /\b(?:livraison\s+(?:gratuite|offerte)|franco(?:\s+de\s+port)?|free\s+(?:delivery|shipping))\b/iu

export function readSupplierOrderProductIds(node: Element): string[] | null | undefined {
  const products = attribute(node, 'data-product-ids') ?? attribute(node, 'data-product-id')
  if (products === null) {
    return undefined
  }
  const ids = products.trim().split(/[\s,]+/u)
  return ids.length <= 1000 && ids.every((id) => /^[\w:.-]{1,240}$/u.test(id)) ? ids : null
}

export function readSupplierOrderConditionScope(
  message: string,
  productIds?: string[]
): PegolottiSupplierOrderRequirement['scope'] | null {
  if (freeDelivery.test(message) && !checkoutValidation.test(message)) {
    return null
  }
  const fulfillment = /\b(?:livraison|delivery)\b/iu.test(message)
    ? ('delivery' as const)
    : /\b(?:retrait|pickup|pick-up)\b/iu.test(message)
      ? ('pickup' as const)
      : undefined
  const productMinimum = /\b(?:ce|cet|this)\s+(?:produit|article|product|item)\b/iu.test(message)
  if (productMinimum) {
    return null
  }
  const category = /\b(?:cat[eé]gorie|category)\s+["«“']?([^()[\].,:;!?]{1,120})/iu
    .exec(message)?.[1]
    ?.trim()
    .replace(/["»”']$/u, '')
    .trim()
  if (category) {
    return { kind: 'category', category, fulfillment }
  }
  if (productIds?.length) {
    return { kind: 'products', productIds, fulfillment }
  }
  const cart =
    /\b(?:panier|cart|minimum\s+(?:order|purchase)|minimum\s+de\s+commande|montant\s+minimum\s+de\s+commande|(?:par|pour\s+(?:toute|chaque)|chaque)\s+commande|per\s+(?:order|purchase))\b|(?:^|\s)à\s+la\s+commande\b/iu.test(
      message
    ) || checkoutValidation.test(message)
  return { kind: cart ? 'cart' : 'unknown', fulfillment }
}
