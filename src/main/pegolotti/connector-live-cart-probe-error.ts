import type { SupplierCatalogueProduct } from './supplier-adapter'
import type {
  ConnectorLiveCartCatalogueSummary,
  ConnectorLiveCartNativeDiagnostic
} from '../../shared/pegolotti-connector-cart-diagnostic'
export type { ConnectorLiveCartCatalogueSummary } from '../../shared/pegolotti-connector-cart-diagnostic'

const messages = {
  'quantity-constraints-unverified':
    'Aucune référence lue ne fournit ensemble un minimum et un pas de quantité vérifiés pour le test du panier.',
  'no-orderable-reference':
    'Aucune référence lue ne fournit un prix, une base fiscale et une disponibilité permettant le test du panier.',
  'no-eligible-reference':
    'Aucune référence lue ne permet un changement réversible avec les quantités et les lignes du panier initial.',
  'catalogue-traversal-incomplete':
    'La lecture bornée du catalogue ne permet pas de sélectionner une référence vérifiée pour le panier.',
  'account-changed':
    'Le compte fournisseur a changé entre les lectures vérifiées du connecteur et du panier.',
  'request-changed': 'La demande de connecteur a changé pendant le test du panier.',
  'journal-scope-changed':
    'Le périmètre du manifeste ou du journal du panier a changé. Relis le brouillon natif avant de reprendre la recette.',
  'cart-capabilities-unavailable':
    'La lecture du compte, du catalogue et du panier est nécessaire au test réversible.',
  'baseline-recovery-mismatch':
    'Le lecteur de restauration ne confirme pas le panier initial avant le test.',
  'tested-line-changed': 'La ligne testée a changé en dehors du test contrôlé.',
  'baseline-cart-changed': 'Le panier a changé avant la première modification du test.',
  'cart-constraints-changed':
    'Les règles de quantité ou les autres lignes du panier ont changé pendant le test.',
  'restoration-mismatch': 'Le lecteur de restauration ne confirme pas le panier initial.',
  'restored-candidate-mismatch':
    'Le lecteur du candidat ne confirme pas le panier rétabli par le lecteur de restauration.',
  'checkout-qualification-required':
    'Le panier reste bloqué ou ses conditions sont inconnues. Termine la qualification du récapitulatif avant de conclure à son indisponibilité ; si la sonde ne peut pas atteindre le minimum, déclare checkout unverified avec cette cause.',
  'checkout-route-discovered':
    'Un récapitulatif a été découvert sur le panier admissible. Conserve sa route observée dans checkout puis repasse les recettes.',
  'checkout-review-unverified':
    'La route du récapitulatif a été observée mais sa lecture authentifiée reste à vérifier.'
} as const satisfies Record<
  Exclude<ConnectorLiveCartNativeDiagnostic['code'], 'portal-context-missing'>,
  string
>

export type ConnectorLiveCartProbeErrorCode = keyof typeof messages

function boundedCount(count: number, maximum = 20_000): number {
  return Number.isSafeInteger(count) && count >= 0 ? Math.min(count, maximum) : 0
}

function catalogueSummary(summary: ConnectorLiveCartCatalogueSummary) {
  const productCount = boundedCount(summary.productCount)
  return {
    productCount,
    minQuantityKnownCount: boundedCount(summary.minQuantityKnownCount, productCount),
    quantityStepKnownCount: boundedCount(summary.quantityStepKnownCount, productCount),
    quantityConstraintsKnownCount: boundedCount(
      summary.quantityConstraintsKnownCount,
      productCount
    ),
    orderableQuantityConstraintsKnownCount: boundedCount(
      summary.orderableQuantityConstraintsKnownCount,
      productCount
    ),
    orderableCount: boundedCount(summary.orderableCount, productCount),
    eligibleCount: boundedCount(summary.eligibleCount, productCount)
  }
}

export class ConnectorLiveCartProbeError extends Error {
  readonly catalogueRead?: ConnectorLiveCartCatalogueSummary

  constructor(
    readonly code: ConnectorLiveCartProbeErrorCode,
    summary?: ConnectorLiveCartCatalogueSummary
  ) {
    super(messages[code])
    this.catalogueRead = summary && catalogueSummary(summary)
  }
}

export function summarizeConnectorLiveCartCatalogue(
  products: readonly SupplierCatalogueProduct[],
  eligibleCount: number
): ConnectorLiveCartCatalogueSummary {
  const knownQuantity = (quantity: number | null | undefined) =>
    Number.isSafeInteger(quantity) && (quantity ?? 0) > 0
  const orderable = (product: SupplierCatalogueProduct) =>
    product.amountCents != null &&
    product.taxBasis != null &&
    product.availability !== 'unavailable'
  return catalogueSummary({
    productCount: products.length,
    minQuantityKnownCount: products.filter((product) => knownQuantity(product.minQuantity)).length,
    quantityStepKnownCount: products.filter((product) => knownQuantity(product.quantityStep))
      .length,
    quantityConstraintsKnownCount: products.filter(
      (product) => knownQuantity(product.minQuantity) && knownQuantity(product.quantityStep)
    ).length,
    orderableQuantityConstraintsKnownCount: products.filter(
      (product) =>
        orderable(product) &&
        knownQuantity(product.minQuantity) &&
        knownQuantity(product.quantityStep)
    ).length,
    orderableCount: products.filter(orderable).length,
    eligibleCount
  })
}

export function connectorLiveCartCatalogueSelectionError(
  summary: ConnectorLiveCartCatalogueSummary
): ConnectorLiveCartProbeError {
  return new ConnectorLiveCartProbeError(
    summary.orderableCount === 0 ? 'no-orderable-reference' : 'no-eligible-reference',
    summary
  )
}

export function connectorLiveCartProbeNativeDiagnostic(error: unknown) {
  if (!(error instanceof ConnectorLiveCartProbeError) || !Object.hasOwn(messages, error.code)) {
    return undefined
  }
  return {
    code: error.code,
    message: messages[error.code],
    ...(error.catalogueRead && { catalogueRead: catalogueSummary(error.catalogueRead) })
  }
}
