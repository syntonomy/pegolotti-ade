import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { odooProductUrl } from './odoo-catalogue'
import { odooId, parseOdooProduct } from './odoo-product'
import {
  odooTransportPortal,
  readOdooPage,
  verifyOdooAccount,
  type OdooTransport
} from './odoo-portal-read'
import { odooSavedCombination, resolveOdooVariant } from './odoo-variants'
import { SupplierLoginRequired, type SupplierDispatchOffer } from './supplier-adapter'

const parisDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' })

export async function readOdooDispatchOffer(
  transport: OdooTransport,
  accountKey: string,
  saved: PegolottiCatalogueProduct,
  supplierId: PegolottiLiveSupplierId
): Promise<SupplierDispatchOffer> {
  const portal = odooTransportPortal(transport)
  const url = odooProductUrl(saved.sourceUrl ?? '', portal)
  if (!url) {
    throw new Error(`La référence ${portal.name} n’a pas de fiche vérifiable.`)
  }
  const detail = parseOdooProduct(
    await readOdooPage(transport, url.pathname, accountKey),
    url,
    portal
  )
  if (!detail || detail.unsupportedOptions || detail.templateId !== odooId(saved.variantGroupId)) {
    throw new Error(`La référence a changé sur le portail ${portal.name}.`)
  }
  const combination = odooSavedCombination(detail, saved)
  const { product, stockPacks: freePacks } = await resolveOdooVariant(
    transport,
    detail,
    combination
  )
  if ((await verifyOdooAccount(transport)) !== accountKey) {
    throw new SupplierLoginRequired(
      `Le compte ${portal.name} a changé pendant la lecture du tarif.`
    )
  }
  if (
    !product ||
    product.id !== saved.id ||
    (saved.reference && product.reference !== saved.reference)
  ) {
    throw new Error(`La variante exacte n’a pas été confirmée sur le portail ${portal.name}.`)
  }
  const defaultVariant = odooId(product.id) === detail.variantId
  const stockPacks =
    product.availability === 'unavailable' || (defaultVariant && !detail.purchasable)
      ? 0
      : freePacks
  const observed = new Date()
  const priceConfirmed = !defaultVariant || detail.product.amountCents === product.amountCents
  return {
    product: {
      ...product,
      supplierId,
      observedAt: observed.toISOString(),
      amountCents: priceConfirmed ? product.amountCents : null,
      availability:
        stockPacks === 0 ? 'unavailable' : stockPacks ? 'available' : product.availability
    },
    vatRate: defaultVariant && priceConfirmed ? detail.vatRate : null,
    stockPacks,
    availableOn: stockPacks ? parisDay.format(observed) : null,
    deliveryOn: null,
    validThrough: null
  }
}
