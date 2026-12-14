import { setTimeout as delay } from 'node:timers/promises'
import type { OdooReadProfile } from './odoo-read-profile'
import { parseOdooCatalogue } from './odoo-catalogue'
import { odooTransportPortal, readOdooPage, type OdooTransport } from './odoo-portal-read'
import type { SupplierCatalogueProduct, SupplierPromotionCollection } from './supplier-adapter'
import { SupplierPaginationError, SupplierPortalContractError } from './supplier-failure-log'

// A safety bound against looping portals; a healthy listing ends long before.
const maxPages = 1_000
const pageSpacingMs = 750

export async function collectOdooPromotions(
  transport: OdooTransport,
  accountKey: string,
  signal: AbortSignal,
  profile?: OdooReadProfile
): Promise<SupplierPromotionCollection> {
  const offers = new Map<string, SupplierCatalogueProduct>()
  const seen = new Map<string, string>()
  const visited = new Set<string>()
  const conflicts = new Set<string>()
  const regular = new Set<string>()
  const portal = odooTransportPortal(transport)
  let path: string | null = portal.routes.catalogue
  for (let page = 1; path && page <= maxPages; page += 1) {
    signal.throwIfAborted()
    const listing = parseOdooCatalogue(
      await readOdooPage(transport, path, accountKey),
      page,
      portal,
      profile
    )
    if (!listing.recognized) {
      throw new SupplierPortalContractError(
        `La liste des offres ${portal.name} n’a pas été reconnue.`
      )
    }
    const signature = listing.products
      .map(({ pathname }) => pathname)
      .sort()
      .join('\n')
    if (signature && visited.has(signature)) {
      throw new SupplierPaginationError(`${portal.name} répète la même liste de produits.`)
    }
    visited.add(signature)
    for (const reference of listing.regularPriceReferences) {
      regular.add(`listing:${reference.replace(/^Odoo /, '')}`)
    }
    for (const card of listing.prices) {
      const id = `listing:${card.reference.replace(/^Odoo /, '')}`
      const old = seen.get(id)
      const previous =
        card.promotionEvidence?.kind === 'struck-price'
          ? card.promotionEvidence.previousAmountCents
          : null
      const price = [card.amountCents, card.taxBasis, previous].join(':')
      if (old !== undefined && old !== price) {
        conflicts.add(id)
      }
      seen.set(id, price)
      if (card.promotion === 'active' && card.promotionEvidence?.kind === 'struck-price') {
        offers.set(id, { ...card, id })
      }
    }
    path = listing.nextPath
    if (path && page < maxPages) {
      await delay(pageSpacingMs, undefined, { signal })
    }
  }
  return {
    products: [...offers.values()].filter(({ id }) => !conflicts.has(id)),
    coverage: 'partial',
    observedRegularIds: [...regular].filter((id) => !conflicts.has(id) && !offers.has(id))
  }
}
