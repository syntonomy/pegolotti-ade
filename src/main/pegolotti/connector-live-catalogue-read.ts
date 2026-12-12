import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import type { ConnectorProgramReadObserver } from './connector-program-failure-observer'
import { createSupplierPromotionCatalogue } from './supplier-promotion-catalogue'
import {
  ConnectorLiveReadBudgetExceeded,
  type ConnectorLiveReadBudget
} from './connector-live-read-budget'
import { ConnectorObservedManifestOmissions } from './connector-observed-capabilities'
import { connectorLiveReadFailure } from './connector-recipe-diagnostic'

export async function readConnectorLiveCatalogue(
  manifest: PegolottiConnectorManifest,
  adapter: SupplierAdapter,
  accountKey: string,
  assertCurrent: () => void,
  budget: ConnectorLiveReadBudget,
  programFailures?: ConnectorProgramReadObserver
) {
  if (!adapter.catalogue) {
    throw new SupplierPortalContractError('La lecture du compte et du catalogue est indisponible.')
  }
  const promotions =
    manifest.version === 1 && manifest.promotions?.mode === 'catalogue'
      ? createSupplierPromotionCatalogue(manifest.promotions.coverage)
      : undefined
  const readPage = async (cursor: string | null) => {
    const read = () => adapter.catalogue!(accountKey, cursor)
    const captured = programFailures
      ? await programFailures.read('catalogue', read)
      : { value: await read() }
    if (captured.value.incomplete && 'failure' in captured && captured.failure) {
      throw captured.failure.error
    }
    promotions?.observe(captured.value)
    budget.pageRead()
    return captured.value
  }
  let catalogue = await readPage(null)
  assertCurrent()
  const partialReadOnly =
    manifest.version === 1 &&
    manifest.mode === 'catalogue-read-only' &&
    manifest.catalogueCoverage === 'partial'
  if (catalogue.incomplete && !partialReadOnly) {
    throw new SupplierPortalContractError('La première page du catalogue est incomplète.')
  }
  if (
    partialReadOnly &&
    !catalogue.products.some(
      (product) =>
        declarativeCatalogue.shape.products.element.safeParse(product).success &&
        typeof product.amountCents === 'number' &&
        Number.isSafeInteger(product.amountCents) &&
        product.amountCents >= 0 &&
        (product.taxBasis === 'HT' || product.taxBasis === 'TTC')
    )
  ) {
    throw new SupplierPortalContractError(
      'Aucun article identifiable avec un prix exploitable n’a été vérifié.'
    )
  }
  const products = new Map(catalogue.products.map((product) => [product.id, product]))
  const cursors = new Set<string>()
  let pages = 1
  let incomplete = Boolean(catalogue.incomplete)
  while (catalogue.nextCursor !== null && !partialReadOnly) {
    const cursor = catalogue.nextCursor
    if (Date.now() > budget.deadline()) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
    if (cursors.has(cursor) || pages >= 200) {
      throw new SupplierPortalContractError(
        'Le catalogue dépasse la recette réelle bornée ou répète son point de reprise.'
      )
    }
    cursors.add(cursor)
    assertCurrent()
    catalogue = await readPage(cursor)
    assertCurrent()
    pages++
    incomplete ||= Boolean(catalogue.incomplete)
    for (const product of catalogue.products) {
      products.set(product.id, product)
    }
    if (products.size > 20_000 || catalogue.incomplete) {
      throw new SupplierPortalContractError(
        'Le catalogue réel ne confirme pas sa couverture complète.'
      )
    }
  }
  if (
    !partialReadOnly &&
    (products.size === 0 ||
      [...products.values()].some(
        (product) => product.amountCents == null || product.taxBasis == null
      ))
  ) {
    throw new SupplierPortalContractError(
      'Le catalogue réel ne confirme pas le prix et la base fiscale de chaque référence.'
    )
  }
  const observed = [...products.values()]
  if (
    manifest.version === 1 &&
    manifest.promotions?.mode !== 'catalogue' &&
    observed.some(({ promotion }) => promotion === 'active')
  ) {
    throw connectorLiveReadFailure(
      'promotions',
      new ConnectorObservedManifestOmissions([
        {
          path: ['promotions'],
          code: 'observed-capability-omitted',
          message:
            'Des promotions actives ont été lues dans le catalogue. Conserve leur relevé au lieu de déclarer cette capacité indisponible.'
        }
      ])
    )
  }
  return {
    products: observed,
    ...(promotions && {
      promotions: promotions.result(!incomplete && catalogue.nextCursor === null)
    }),
    proof: {
      complete: !incomplete && catalogue.nextCursor === null,
      pages,
      products: products.size,
      pricedProducts: observed.filter(
        (product) => product.amountCents != null && product.taxBasis != null
      ).length,
      imageUrls: observed.filter((product) => product.imageUrl != null).length,
      minimums: observed.filter((product) => product.minQuantity != null).length,
      quantitySteps: observed.filter((product) => product.quantityStep != null).length,
      stockEvidence: observed.filter((product) => product.stockEvidence != null).length
    }
  }
}
