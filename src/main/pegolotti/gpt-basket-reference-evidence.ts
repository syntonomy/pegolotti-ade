import { projectStoreLinksV6 } from '../../../vendor/pegolotti-gpt/lab/store-projection-v6.mjs'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiBasketDatedDeliveryPrice,
  PegolottiBasketEngine,
  PegolottiBasketIssue,
  PegolottiBasketReferenceEvidence,
  PegolottiBasketResult
} from '../../shared/pegolotti-basket'
import type { PegolottiBasketRequiredReference } from '../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import type { SupplierDispatchOffer } from './supplier-adapter'
import { commercialCatalogueCategory } from './supplier-catalogue'
import {
  createGptDispatchRegistry,
  type GptDispatchData,
  type GptDispatchNeed,
  type GptDispatchOffer,
  type GptDispatchScenario
} from './gpt-dispatch/engine'

export type ConfirmedDispatchOffer = { offer: GptDispatchOffer; category?: string | null }

export function currentDispatchData({
  asOf,
  suppliers,
  offers,
  items,
  catalog,
  undatedReceptionOfferIds,
  catalogueCategories
}: {
  asOf: string
  suppliers: ReadonlyMap<PegolottiLiveSupplierId, string>
  offers: Iterable<ConfirmedDispatchOffer>
  items: GptDispatchNeed[]
  catalog: Parameters<typeof projectStoreLinksV6>[1] &
    Pick<NonNullable<GptDispatchData['catalog']>, 'products'>
  undatedReceptionOfferIds: string[]
  catalogueCategories: NonNullable<GptDispatchData['commercialWorkspace']>['catalogueCategories']
}): GptDispatchData {
  const confirmed = [...offers]
  const offerFacts = confirmed.flatMap(({ offer, category }) => {
    const tag = commercialCatalogueCategory(category)
    return tag ? [{ offerId: offer.id, tags: [tag], tagsKnown: true }] : []
  })
  const scenario: GptDispatchScenario = {
    format: 'offers-v4',
    asOf,
    suppliers: [...suppliers].map(([id, name]) => ({ id, name, agreementText: '' })),
    offers: confirmed.map(({ offer }) => offer),
    ...projectStoreLinksV6(items, catalog)
  }
  return {
    scenario,
    catalog,
    registry: createGptDispatchRegistry(scenario),
    commercialWorkspace: { format: 'commercial-v7', buyer: null, offerFacts, catalogueCategories },
    ...(undatedReceptionOfferIds.length > 0 && { invoiceContext: { undatedReceptionOfferIds } })
  }
}

export function basketReferenceKey(supplierId: PegolottiLiveSupplierId, productId: string): string {
  return JSON.stringify([supplierId, productId])
}

export function basketReferenceFacts(offers: readonly SupplierDispatchOffer[]) {
  const facts = new Map<string, SupplierDispatchOffer | null>()
  for (const fact of offers) {
    const key = basketReferenceKey(fact.product.supplierId, fact.product.id)
    facts.set(key, facts.has(key) ? null : fact)
  }
  return facts
}

export function basketReferenceEvidence(
  link: PegolottiStoreOfferLink,
  supplierName: string,
  fact: SupplierDispatchOffer | null | undefined,
  defaultOfferLinkId?: string
): PegolottiBasketReferenceEvidence {
  const observed = fact?.product ?? link.offer ?? link.offerWhenLinked
  const datedDeliveryPrice = pricedDeliveryDate(fact)
  return {
    supplierId: link.supplierId,
    supplierName,
    supplierProductId: link.supplierProductId,
    offerName: observed.name,
    reference: observed.reference ?? null,
    ...(link.id === defaultOfferLinkId && { defaultReference: true }),
    ...(link.usageComment && { usageComment: link.usageComment }),
    variant: observed.variant ?? undefined,
    ...(datedDeliveryPrice && { datedDeliveryPrice })
  }
}

function pricedDeliveryDate(
  fact: SupplierDispatchOffer | null | undefined
): PegolottiBasketDatedDeliveryPrice | undefined {
  const proof = fact?.datedDeliveryPrice
  return proof ? { date: proof.date, establishment: proof.establishment } : undefined
}

export function attachBasketLineEvidence(
  result: PegolottiBasketResult,
  facts: ReadonlyMap<string, SupplierDispatchOffer | null>,
  currentPriceOnly: ReadonlyMap<string, string>
): PegolottiBasketResult {
  if (!('lines' in result)) {
    return result
  }
  return {
    ...result,
    lines: result.lines.map((line) => {
      const key = basketReferenceKey(line.supplierId, line.supplierProductId)
      const fact = facts.get(key)
      const datedDeliveryPrice = pricedDeliveryDate(fact)
      const supplierReference = fact?.product.reference
      return {
        ...line,
        ...(supplierReference && { supplierReference }),
        ...(datedDeliveryPrice && { datedDeliveryPrice }),
        ...(currentPriceOnly.has(key) && { currentPriceOnly: true }),
        ...(fact?.catalogueReading && { priceToRecheck: true }),
        ...(fact?.product.taxBasis === 'HT' && fact.vatRate == null && { vatToConfirm: true }),
        ...(fact?.priceFulfillment && { priceFulfillment: fact.priceFulfillment })
      }
    })
  }
}

export function attachBasketReferenceContext(
  basket: PegolottiBasketResult,
  offerEvidence: NonNullable<PegolottiBasketEngine['offerEvidence']>,
  referenceScope: NonNullable<PegolottiBasketEngine['referenceScope']>,
  issues: PegolottiBasketIssue[],
  supplierName: (id: PegolottiLiveSupplierId) => string
): PegolottiBasketResult {
  const conditionSuppliers = new Set(
    issues.flatMap(({ kind, supplierId }) =>
      kind === 'conditions' && supplierId ? [supplierId] : []
    )
  )
  return basket.engine
    ? {
        ...basket,
        engine: {
          ...basket.engine,
          ...(issues.length ? { issues } : {}),
          ...(offerEvidence.length ? { offerEvidence } : {}),
          ...(referenceScope.length ? { referenceScope } : {}),
          ...(!('suppliers' in basket) &&
            conditionSuppliers.size > 0 && {
              conditionSuppliers: [...conditionSuppliers].map((id) => ({
                id,
                name: supplierName(id)
              }))
            })
        }
      }
    : basket
}

export function unlinkedBasketReferenceEvidence(
  reference: PegolottiBasketRequiredReference,
  productName: string,
  supplierName: string
): PegolottiBasketReferenceEvidence & { blocker: string; reason: string } {
  const reason = 'La référence imposée a changé. Compare de nouveau les offres ou libère le choix.'
  return {
    supplierId: reference.supplierId,
    supplierName,
    supplierProductId: reference.supplierProductId,
    offerName: reference.offerName,
    reference: null,
    variant: reference.variant ?? undefined,
    reason,
    blocker: `${productName} · ${reason}`
  }
}
