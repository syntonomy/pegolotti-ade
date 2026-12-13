import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiBasketLine,
  PegolottiBasketResult,
  PegolottiBasketSupplierQuote
} from '../../shared/pegolotti-basket'
import type { PegolottiBasketConditionAgreement } from '../../shared/pegolotti-basket-conditions'
import { projectGptBasketConditionProof } from './gpt-basket-condition-proof'
import { projectBasketStockTargets } from './gpt-basket-stock-targets'
import {
  quoteGptCommercialBasket,
  type GptDispatchCandidate,
  type GptDispatchDeclaredPurchase,
  type GptDispatchLine,
  type GptDispatchResult,
  type PegolottiDispatchSnapshot
} from './gpt-dispatch/engine'

const parisDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' })

export function dispatchObservedDay(value: Date | string | null | undefined): string | null {
  const instant = value instanceof Date ? value.getTime() : value ? Date.parse(value) : Number.NaN
  return Number.isFinite(instant) ? parisDay.format(instant) : null
}

export function dispatchAmountCents(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  const cents = Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100)
  return Number.isSafeInteger(cents) ? cents : null
}

export function displayDispatchQuantity(
  quantity: number,
  unit: GptDispatchLine['unit']
): Pick<PegolottiBasketLine, 'quantity' | 'unit'> | null {
  switch (unit) {
    case 'g':
      return { quantity: quantity / 1000, unit: 'kg' }
    case 'ml':
      return { quantity: quantity / 1000, unit: 'l' }
    case 'kg':
    case 'l':
    case 'piece':
      return { quantity, unit }
    case 'm':
    case 'sale_unit':
      return null
  }
}

function engineDetails(
  asOf: string,
  searchComplete: boolean,
  blockers: readonly string[],
  source: 'archive' | 'current'
) {
  return {
    version: 'lab-v25' as const,
    asOf,
    source,
    searchComplete,
    blockers: [...new Set(blockers)].slice(0, 30)
  }
}

export function incompleteDispatch(
  asOf: string,
  blockers: readonly string[],
  productIds: string[],
  source: 'archive' | 'current'
): PegolottiBasketResult {
  return { status: 'incomplete', productIds, engine: engineDetails(asOf, false, blockers, source) }
}

type SelectedReferences = ReadonlyMap<string, string>

function projectDeclaredConditions(
  declaration: GptDispatchDeclaredPurchase,
  rfa: GptDispatchCandidate['metrics']['rfaBySupplier'][number] | undefined
): NonNullable<PegolottiBasketSupplierQuote['declaredConditions']> {
  const { rebate, revision, updatedAt, example, observedOnPortal, summary } = declaration
  const context = {
    revision,
    updatedAt,
    example,
    ...(observedOnPortal && { observedOnPortal }),
    summary,
    annualRebate: declaration.annualRebate
  }
  if (rebate && rfa) {
    return {
      ...context,
      annualRebateDetails: {
        ...rebate,
        estimatedIncrementHtEur: rfa.currentIncrementHt,
        includedInEconomic: rfa.flow?.includedInEconomic ?? false
      }
    }
  }
  return { ...context, annualRebate: context.annualRebate === 'none' ? 'none' : 'unknown' }
}

export function projectDispatch(
  snapshot: PegolottiDispatchSnapshot,
  result: GptDispatchResult,
  refs: SelectedReferences,
  products: ReadonlyMap<string, string>,
  source: 'archive' | 'current',
  conditionAgreements?: ReadonlyMap<string, PegolottiBasketConditionAgreement>
): PegolottiBasketResult {
  const { selected, solver } = result
  const { scenario } = snapshot.data
  const liveSuppliers = new Map(
    scenario.suppliers.flatMap(({ id }) =>
      isPegolottiLiveSupplierId(id) ? [[id, id] as const] : []
    )
  )
  const stockTargets =
    source === 'current' ? projectBasketStockTargets(snapshot, result, liveSuppliers) : []
  const stockEvidence = stockTargets.length ? { stockTargets } : {}

  if (!selected) {
    const issues = result.candidates.flatMap(({ issues: rows }) => rows)
    const missingProducts = solver.missingEligibleNeeds.map((id) => products.get(id) ?? id)
    const blockers = [
      ...issues.map(({ message }) => message),
      ...solver.excludedOffers.map(({ needId, offerId, reason }) => {
        const need = scenario.items.find(({ id }) => id === needId)
        const offer = scenario.offers.find(({ id }) => id === offerId)
        return [need?.name, offer?.name, reason].filter(Boolean).join(' · ')
      })
    ]
    return {
      status: !solver.searchComplete
        ? 'search-limited'
        : missingProducts.length || issues.some(({ kind }) => kind === 'unknown')
          ? 'incomplete'
          : 'infeasible',
      productIds: missingProducts,
      engine: {
        ...engineDetails(scenario.asOf, solver.searchComplete, blockers, source),
        ...stockEvidence
      }
    }
  }

  const storeLinks = new Map(
    source === 'current'
      ? snapshot.data.catalog?.references
          ?.filter(({ decision }) => decision === 'accepted')
          .map(({ productId, offerId, id }) => [JSON.stringify([productId, offerId]), id] as const)
      : undefined
  )
  const lines: PegolottiBasketLine[] = []
  for (const line of selected.lines) {
    const supplierId = liveSuppliers.get(line.supplierId)
    const quantity = displayDispatchQuantity(line.quantity, line.unit)
    const subtotalCents = dispatchAmountCents(line.gross_eur)
    if (!supplierId || !quantity || subtotalCents === null) {
      return incompleteDispatch(
        scenario.asOf,
        [`La ligne ${line.offerName} utilise un fournisseur, un prix ou une unité à vérifier.`],
        [products.get(line.needId) ?? line.productId],
        source
      )
    }
    const packText = line.packText?.trim()
    const link = scenario.compatibilities.find(
      ({ needId, offerId }) => needId === line.needId && offerId === line.offerId
    )
    const productId = products.get(line.needId) ?? line.productId
    const storeOfferLinkId = storeLinks.get(JSON.stringify([productId, line.offerId]))
    lines.push({
      productId,
      productName: line.name,
      supplierId,
      supplierProductId: refs.get(line.offerId) ?? line.offerId,
      ...(storeOfferLinkId !== undefined && { storeOfferLinkId }),
      offerName: line.offerName,
      ...(packText && { packText }),
      ...(link?.kind === 'alternative' && link.decision === 'accepted' && { alternative: true }),
      packs: line.packs,
      ...quantity,
      subtotalCents
    })
  }

  const context = snapshot.data.invoiceContext
  const declarations =
    context && 'declaredPurchases' in context ? context.declaredPurchases : undefined
  const declaredPurchasePricing =
    Object.keys(declarations ?? {}).length > 0 &&
    selected.metrics.certainRfaEur === 0 &&
    selected.nativeQuotes.every(({ totals }) => !totals?.deferred_credit_eur)
  const suppliers: PegolottiBasketSupplierQuote[] = []
  for (const quote of selected.nativeQuotes) {
    const nativeSupplierId = quote.supplierId
    const supplierId = nativeSupplierId && liveSuppliers.get(nativeSupplierId)
    const payableCents = dispatchAmountCents(quote.totals?.cash_eur)
    const deferredCreditCents = dispatchAmountCents(quote.totals?.deferred_credit_eur)
    if (!nativeSupplierId || !supplierId || payableCents === null || deferredCreditCents === null) {
      return incompleteDispatch(
        scenario.asOf,
        ['Le détail HT du calcul GPT est incomplet.'],
        [],
        source
      )
    }
    // V11 only reproduces the breakdown of a pure delivery quote without logistics overrides.
    const breakdown =
      quote.mode === 'delivery' && snapshot.settings.logistics?.enabled !== true
        ? quoteGptCommercialBasket(
            selected.lines.filter(({ supplierId: nativeId }) => nativeId === quote.supplierId),
            snapshot.data
          )
        : null
    const totals = breakdown?.commercialComplete ? breakdown.totals : null
    const agreement = source === 'current' ? conditionAgreements?.get(nativeSupplierId) : undefined
    const program =
      agreement &&
      snapshot.data.registry.commercialPrograms?.findLast(
        ({ supplierId: id, sourceKey }) =>
          id === nativeSupplierId && sourceKey === agreement.sourceKey
      )
    const conditionProof =
      agreement &&
      program &&
      projectGptBasketConditionProof(agreement, program, quote, selected.lines)
    const declaration = declarations?.[nativeSupplierId]
    const rfa = selected.metrics.rfaBySupplier.find(({ supplierId: id }) => id === nativeSupplierId)
    const declaredConditions = declaration && projectDeclaredConditions(declaration, rfa)
    suppliers.push({
      supplierId,
      supplierName: scenario.suppliers.find(({ id }) => id === nativeSupplierId)?.name,
      payableCents,
      deferredCreditCents,
      subtotalCents: dispatchAmountCents(totals?.gross_eur),
      deliveryCents: dispatchAmountCents(totals?.shipping_eur),
      discountCents: dispatchAmountCents(totals?.discount_eur),
      ...(declaredConditions && { declaredConditions }),
      ...(conditionProof && { conditionProof })
    })
  }
  return {
    status: solver.provenOptimal ? 'optimal' : 'best-found',
    lines,
    suppliers,
    payableCents: suppliers.reduce((sum, row) => sum + row.payableCents, 0),
    deferredCreditCents: suppliers.reduce((sum, row) => sum + row.deferredCreditCents, 0),
    ...(declaredPurchasePricing && { pricingBasis: 'declared-current-purchase' as const }),
    incrementalRebateCents: suppliers.some(
      ({ declaredConditions }) => declaredConditions?.annualRebate === 'unknown'
    )
      ? undefined
      : (dispatchAmountCents(selected.metrics.incrementalRfaEur) ?? undefined),
    directCashTtcCents: dispatchAmountCents(selected.totals.directCashEur),
    economicCostHtCents:
      declaredPurchasePricing || snapshot.settings.logistics?.enabled === true
        ? null
        : dispatchAmountCents(selected.totals.economicEur),
    stockUses: (selected.stockUsage ?? []).map((usage) => ({
      zoneId: usage.zoneId,
      quantity: usage.quantity,
      unit: usage.unit,
      zone:
        snapshot.settings.stock?.zones?.find(({ id }) => id === usage.zoneId)?.name ?? usage.zoneId
    })),
    engine: { ...engineDetails(scenario.asOf, solver.searchComplete, [], source), ...stockEvidence }
  }
}
