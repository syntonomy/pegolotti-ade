import {
  commercialBasketIssues,
  type DispatchCommercialResolver
} from './gpt-basket-commercial-issues'
export type { DispatchCommercialResolver } from './gpt-basket-commercial-issues'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { SupplierDatabaseRemote } from './database-worker/supplier-storage-client'
import { createHash } from 'node:crypto'
import type { projectStoreLinksV6 } from '../../../vendor/pegolotti-gpt/lab/store-projection-v6.mjs'
import { pegolottiSupplierName, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { eligibleBasketLinks } from './basket-required-reference'
import { basketNeedsOverMaximum, basketPackBlocker } from './basket-draft-validation'
import { applyGptBasketQuantityLimits } from './gpt-basket-module-controls'
import type {
  PegolottiBasketEngine,
  PegolottiBasketInput,
  PegolottiBasketIssue,
  PegolottiBasketReferenceEvidence,
  PegolottiBasketResult
} from '../../shared/pegolotti-basket'
import type { PegolottiTreasuryBudgetReading } from '../../shared/pegolotti-treasury-projection'
import type { PegolottiStoreProduct } from '../../shared/pegolotti-restaurant-store'
import { readBasketOfferCandidate } from './gpt-basket-offer-candidate'
import {
  attachBasketLineEvidence,
  attachBasketReferenceContext,
  basketReferenceEvidence,
  basketReferenceFacts,
  basketReferenceKey,
  currentDispatchData,
  type ConfirmedDispatchOffer,
  unlinkedBasketReferenceEvidence
} from './gpt-basket-reference-evidence'
import { incompleteDispatch, projectDispatch } from './gpt-basket-result'
import { projectPegolottiBasketTreasury } from './gpt-basket-treasury'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'
import { runGptDispatch, type GptDispatchData, type GptDispatchSearch } from './gpt-dispatch/engine'

import { confirmedStoreReferenceSelection } from './store-offer-comparisons'
import type { DispatchOfferQuantityRule } from './dispatch-offer-quantity-rules'
import type { SupplierDispatchOffer } from './supplier-adapter'

export async function planPegolottiBasketFromCurrentEvidence(
  input: PegolottiBasketInput,
  store: Pick<RestaurantStore, 'product'>,
  {
    offers,
    commercial,
    catalogueCategories,
    treasury,
    search,
    allowCurrentPriceOnly = false,
    catalogueReadings = false,
    supplierName = pegolottiSupplierName
  }: {
    offers: readonly SupplierDispatchOffer[]
    commercial: DispatchCommercialResolver
    catalogueCategories?: NonNullable<GptDispatchData['commercialWorkspace']>['catalogueCategories']
    treasury?: PegolottiTreasuryBudgetReading
    search?: GptDispatchSearch
    allowCurrentPriceOnly?: boolean
    /** Same-day catalogue readings count as the day's offer, so a missing one can be refreshed. */
    catalogueReadings?: boolean
    supplierName?: (id: PegolottiLiveSupplierId) => string
  },
  now = new Date()
): Promise<PegolottiBasketResult> {
  const asOf = gptDispatchCivilDate(now)
  const offerEvidence: NonNullable<PegolottiBasketEngine['offerEvidence']> = []
  const referenceScope: NonNullable<PegolottiBasketEngine['referenceScope']> = []
  const suppliers = new Map<PegolottiLiveSupplierId, string>()
  const issues: PegolottiBasketIssue[] = []
  const withEvidence = (
    basket: PegolottiBasketResult,
    selected?: ReturnType<typeof runGptDispatch>['selected']
  ): PegolottiBasketResult => ({
    ...attachBasketReferenceContext(basket, offerEvidence, referenceScope, issues, supplierName),
    ...(treasury && {
      treasuryProjection: projectPegolottiBasketTreasury(
        treasury,
        selected,
        'lines' in basket ? basket.lines : undefined
      )
    })
  })
  if (!input.needs.length) {
    return withEvidence(
      incompleteDispatch(asOf, ['Ajoute un article à la préparation.'], [], 'current')
    )
  }
  const facts = basketReferenceFacts(offers)
  const confirmed = new Map<string, ConfirmedDispatchOffer>()
  const currentPriceOnly = new Map<string, string>()
  const refs = new Map<string, string>()
  const quantityRules = new Map<string, DispatchOfferQuantityRule>()
  const items: GptDispatchData['scenario']['items'] = []
  const products: PegolottiStoreProduct[] = []
  const needProducts: Parameters<typeof projectStoreLinksV6>[1]['needProducts'] = []
  const covered: PegolottiBasketInput['needs'][number][] = []
  const references: Parameters<typeof projectStoreLinksV6>[1]['references'] = []
  const blockers: string[] = []
  let hasUnverifiedOffers = false

  for (const need of input.needs) {
    const record = await store.product(need.productId)
    if (!record) {
      const message = 'Cet article n’existe plus dans Mon magasin.'
      blockers.push(message)
      issues.push({ kind: 'product-missing', productId: need.productId, message })
      continue
    }
    const { product } = record
    const identity = { productId: product.id, productName: product.name }
    const reference = need.requiredReference
    if (reference) {
      referenceScope.push({
        ...identity,
        supplierName: supplierName(reference.supplierId),
        reference
      })
    }
    const links =
      reference && reference.unit !== product.unit ? [] : eligibleBasketLinks(need, record.offers)
    if (reference && !links.length) {
      const row = unlinkedBasketReferenceEvidence(
        reference,
        product.name,
        supplierName(reference.supplierId)
      )
      blockers.push(row.blocker)
      issues.push({
        ...identity,
        kind: 'reference',
        message: row.reason,
        supplierId: row.supplierId,
        supplierProductId: row.supplierProductId
      })
      offerEvidence.push({ ...identity, references: [row] })
      continue
    }
    const packBlocker = basketPackBlocker(need, product.unit, links.length > 0)
    if (packBlocker) {
      blockers.push(`${product.name} · ${packBlocker}`)
      issues.push({ ...identity, kind: 'constraints', message: packBlocker })
      continue
    }
    const start = references.length
    const rows: PegolottiBasketReferenceEvidence[] = []
    const productIssues: PegolottiBasketIssue[] = []
    let unverifiedOffers = false
    let deadline = 0
    let lockedOffer: string | undefined
    // Nothing sells below a whole pack: a need may be exceeded up to the pack that covers it.
    let wholePacks = 0
    for (const link of links) {
      const label = supplierName(link.supplierId)
      const key = basketReferenceKey(link.supplierId, link.supplierProductId)
      const observation = facts.get(key)
      const row = basketReferenceEvidence(link, label, observation, record.defaultOfferLinkId)
      rows.push(row)
      const offerId = `offer:${createHash('sha256').update(key).digest('hex')}`
      const candidate = readBasketOfferCandidate({
        row,
        link,
        product,
        fact: observation,
        offerId,
        previous: confirmed.get(offerId)?.offer,
        requestedPackQuantity: need.packQuantity,
        asOf,
        allowCurrentPriceOnly,
        catalogueReadings
      })
      if ('issue' in candidate) {
        productIssues.push(candidate.issue)
        unverifiedOffers ||= candidate.unverified
        continue
      }
      const { offer, fact, packQuantity, quantityRule } = candidate
      wholePacks = Math.max(
        wholePacks,
        Math.ceil(need.quantity / packQuantity - 1e-9) * packQuantity - need.quantity
      )
      if (quantityRule) {
        quantityRules.set(offerId, quantityRule)
      }
      if (!reference) {
        row.selection = confirmedStoreReferenceSelection(product, link, fact, packQuantity, asOf)
      }
      suppliers.set(link.supplierId, label)
      confirmed.set(offerId, { offer, category: fact.product.category })
      if (candidate.currentPriceOnly) {
        currentPriceOnly.set(key, offerId)
      }
      if (reference) {
        lockedOffer = offerId
      }
      refs.set(offerId, link.supplierProductId)
      references.push({
        id: link.id,
        offerId,
        productId: product.id,
        kind: link.kind === 'exact' ? 'identical' : 'substitute',
        decision: 'accepted',
        note: `Lien Mon magasin ${link.id}`
      })
      deadline = Math.max(deadline, (offer.availableDay ?? 0) + (offer.deliveryDays ?? 0))
    }
    if (start === references.length) {
      issues.push(...productIssues)
      if (productIssues.length) {
        blockers.push(...rows.flatMap(({ blocker }) => (blocker ? [blocker] : [])))
      } else {
        const message = record.offers.some(
          ({ kind, endedAt }) => kind === 'alternative' && endedAt === null
        )
          ? 'Seules des alternatives sont associées. Autorise-les pour cet article ou lie une référence exacte.'
          : 'Lie une référence du catalogue à cet article et confirme son conditionnement.'
        issues.push({ ...identity, kind: 'reference', message })
        blockers.push(`${product.name} · ${message}`)
      }
    } else if (unverifiedOffers) {
      hasUnverifiedOffers = true
    }
    if (rows.some(({ blocker }) => blocker) || (rows.length && start === references.length)) {
      offerEvidence.push({ ...identity, references: rows })
    }
    items.push({
      id: product.id,
      productKey: product.id,
      name: product.name,
      unit: product.unit,
      demand: need.quantity,
      deadline,
      substitution: need.acceptAlternatives ? 'allowed' : 'forbidden',
      maxSurplus: Math.max(need.maximumQuantity - need.quantity, wholePacks),
      ...(lockedOffer && { lockedOffer })
    })
    covered.push({
      ...need,
      maximumQuantity: Math.max(need.maximumQuantity, need.quantity + wholePacks)
    })
    products.push(product)
    needProducts.push({ needId: product.id, productId: product.id })
  }
  const evidence = commercial(
    currentDispatchData({
      asOf,
      suppliers,
      offers: confirmed.values(),
      items,
      catalog: { products, references, needProducts },
      undatedReceptionOfferIds: [...currentPriceOnly.values()],
      catalogueCategories
    }),
    asOf,
    quantityRules
  )
  issues.push(...commercialBasketIssues(evidence))
  blockers.push(...evidence.blockers)
  if (blockers.length) {
    return withEvidence(
      incompleteDispatch(
        asOf,
        blockers,
        [...new Set(issues.flatMap(({ productId }) => (productId ? [productId] : [])))],
        'current'
      )
    )
  }

  const snapshot = {
    data: evidence.data,
    settings: applyGptBasketQuantityLimits(evidence.settings, covered),
    search
  }
  const result = runGptDispatch(snapshot)
  const exceeded = basketNeedsOverMaximum(covered, result.selected?.lines ?? [])
  if (exceeded.length) {
    const message = 'Le nombre de colis dépasse la quantité maximale de la préparation.'
    for (const productId of exceeded) {
      const productName = products.find(({ id }) => id === productId)?.name
      issues.push({ kind: 'constraints', productId, productName, message })
    }
    return withEvidence(incompleteDispatch(asOf, [message], exceeded, 'current'))
  }
  const basket = projectDispatch(
    snapshot,
    result,
    refs,
    new Map(products.map(({ id }) => [id, id])),
    'current',
    evidence.conditionAgreements
  )
  return withEvidence(
    attachBasketLineEvidence(
      hasUnverifiedOffers && basket.status === 'optimal'
        ? { ...basket, status: 'best-found' }
        : basket,
      facts,
      currentPriceOnly
    ),
    'lines' in basket ? result.selected : undefined
  )
}

type RestaurantStore = AwaitableDatabaseMethods<SupplierDatabaseRemote<'restaurantStore'>>
