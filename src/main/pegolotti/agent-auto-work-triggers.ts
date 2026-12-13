import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiAutoWorkAgent } from '../../shared/pegolotti-agent-auto-work'
import {
  isPegolottiCatalogueStale,
  PEGOLOTTI_CATALOGUE_STALE_AFTER_MS
} from '../../shared/pegolotti-catalogue'
import type { AgentAutoWorkMemory } from './agent-auto-work-ledger'
import type { RestaurantPurchasedOffer } from './restaurant-purchased-offers'
import type { SupplierPortalOrderTerms } from './supplier-adapter'

export type AgentAutoWorkObservation = {
  supplierId: PegolottiLiveSupplierId
  orderTerms: SupplierPortalOrderTerms | null
  purchased: readonly RestaurantPurchasedOffer[]
  catalogueUpdatedAt: string | null
}

export type AgentAutoWorkDue = {
  agent: Exclude<PegolottiAutoWorkAgent, 'products'>
  /** Recorded once the agent took the work, so the same trigger waits for its next window. */
  handed: string[]
  observed: Record<string, string>
  reasons: string[]
}

const listed = 8

function localDay(now: number): string {
  const date = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function parseRecord(value: string | undefined): Record<string, unknown> | null {
  if (value === undefined) {
    return null
  }
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return null
  }
}

const euros = (cents: number) => `${(cents / 100).toFixed(2).replace('.', ',')} €`

const names = (offers: readonly RestaurantPurchasedOffer[]) =>
  offers
    .slice(0, listed)
    .map(({ name }) => name)
    .join(', ') + (offers.length > listed ? `, et ${offers.length - listed} autres` : '')

/** Which agents a supplier's latest import gives work to; a first reading only sets the baseline. */
export function planAgentAutoWork(
  observation: AgentAutoWorkObservation,
  memory: AgentAutoWorkMemory,
  enabled: Readonly<Record<AgentAutoWorkDue['agent'], boolean>>,
  now: number
): { due: AgentAutoWorkDue[]; baseline: Record<string, string> } {
  const { supplierId, orderTerms, purchased } = observation
  const day = localDay(now)
  const due: AgentAutoWorkDue[] = []
  const baseline: Record<string, string> = {}
  const handed = (key: string) => memory.handed[key] !== undefined

  const termsKey = `conditions:${supplierId}`
  const terms = {
    order: orderTerms && { requirements: orderTerms.requirements, delivery: orderTerms.delivery },
    steps: Object.fromEntries(
      purchased.map(({ key, minQuantity, quantityStep }) => [key, [minQuantity, quantityStep]])
    )
  }
  const termsValue = JSON.stringify(terms)
  const priorTerms = parseRecord(memory.observed[termsKey])
  if (memory.observed[termsKey] !== termsValue) {
    const handedKey = `${termsKey}:${day}`
    if (!priorTerms || !enabled.conditions) {
      baseline[termsKey] = termsValue
    } else if (!handed(handedKey)) {
      const priorSteps = asRecord(priorTerms.steps) ?? {}
      const changedSteps = purchased.filter(
        ({ key, minQuantity, quantityStep }) =>
          key in priorSteps &&
          JSON.stringify(priorSteps[key]) !== JSON.stringify([minQuantity, quantityStep])
      )
      const reasons = [
        ...(JSON.stringify(priorTerms.order ?? null) !== JSON.stringify(terms.order)
          ? ['Le minimum de commande, le franco ou les frais de livraison publiés ont changé.']
          : []),
        ...(changedSteps.length
          ? [`Minimum ou pas de commande modifié pour : ${names(changedSteps)}.`]
          : [])
      ]
      if (reasons.length) {
        due.push({
          agent: 'conditions',
          handed: [handedKey],
          observed: { [termsKey]: termsValue },
          reasons
        })
      } else {
        baseline[termsKey] = termsValue
      }
    }
  }

  const pricesKey = `purchasing:${supplierId}`
  const pricesValue = JSON.stringify(
    Object.fromEntries(purchased.map(({ key, amountCents }) => [key, amountCents]))
  )
  const priorPrices = parseRecord(memory.observed[pricesKey])
  if (memory.observed[pricesKey] !== pricesValue) {
    const handedKey = `${pricesKey}:${day}`
    const changed =
      priorPrices && enabled.purchasing
        ? purchased.flatMap((offer) => {
            const before = priorPrices[offer.key]
            return typeof before === 'number' &&
              offer.amountCents !== null &&
              before !== offer.amountCents
              ? [{ offer, before, after: offer.amountCents }]
              : []
          })
        : []
    if (!changed.length) {
      baseline[pricesKey] = pricesValue
    } else if (!handed(handedKey)) {
      due.push({
        agent: 'purchasing',
        handed: [handedKey],
        observed: { [pricesKey]: pricesValue },
        reasons: [
          `Prix catalogue modifié sur des produits achetés : ${changed
            .slice(0, listed)
            .map(({ offer, before, after }) => `${offer.name} (${euros(before)} → ${euros(after)})`)
            .join(', ')}${changed.length > listed ? `, et ${changed.length - listed} autres` : ''}.`
        ]
      })
    }
  }

  if (enabled.suppliers) {
    const staleKey = `suppliers-stale:${supplierId}:${day}`
    // Missing delivery terms only change with a new connector delivery, so each published set is checked once.
    const deliveryKey = `suppliers-delivery:${supplierId}`
    const deliveryValue = JSON.stringify(orderTerms)
    const stale =
      isPegolottiCatalogueStale(observation.catalogueUpdatedAt, now) && !handed(staleKey)
    const deliveryMissing =
      orderTerms !== null &&
      !orderTerms.delivery &&
      memory.observed[deliveryKey] !== deliveryValue &&
      !handed(`${deliveryKey}:${day}`)
    if (orderTerms?.delivery && memory.observed[deliveryKey] !== deliveryValue) {
      baseline[deliveryKey] = deliveryValue
    }
    if (stale || deliveryMissing) {
      due.push({
        agent: 'suppliers',
        handed: [
          ...(stale ? [staleKey] : []),
          ...(deliveryMissing ? [`${deliveryKey}:${day}`] : [])
        ],
        observed: deliveryMissing ? { [deliveryKey]: deliveryValue } : {},
        reasons: [
          ...(stale ? ['Le catalogue n’a pas été relu depuis plus de 48 heures.'] : []),
          ...(deliveryMissing
            ? [
                'Le connecteur n’enregistre ni jours de livraison, ni heure limite, ni frais de port.'
              ]
            : [])
        ]
      })
    }
  }
  return { due, baseline }
}

/** When a supplier's automatic work must be read again without a new import: once its catalogue
 *  turns stale, then in each following day's window while it stays stale. */
export function nextAgentAutoWorkCheck(
  catalogueUpdatedAt: string | null,
  now: number
): number | null {
  const updatedAt = Date.parse(catalogueUpdatedAt ?? '')
  if (!Number.isFinite(updatedAt)) {
    return null
  }
  const staleAt = updatedAt + PEGOLOTTI_CATALOGUE_STALE_AFTER_MS + 1
  if (staleAt > now) {
    return staleAt
  }
  const nextDay = new Date(now)
  nextDay.setHours(24, 0, 0, 0)
  return nextDay.getTime()
}
