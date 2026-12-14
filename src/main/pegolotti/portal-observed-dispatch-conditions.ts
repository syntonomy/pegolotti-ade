import { commercialAgreementCitationsV7 } from '../../../vendor/pegolotti-gpt/lab/commercial-program-v7.mjs'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  pegolottiDeliveryWeekdays,
  type PegolottiSupplierDeliveryTerms
} from '../../shared/pegolotti-supplier-delivery-terms'
import {
  normalizeSupplierOrderCategory,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import type { DeclaredDispatchCondition } from './declared-dispatch-pricing'
import type { GptDispatchCommercialProgram, GptDispatchCommercialRule } from './gpt-dispatch/engine'
import type { SupplierPortalOrderTerms } from './supplier-adapter'
import type { PegolottiSupplierMinimumScope } from '../../shared/pegolotti-basket-preferences'

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
const weekdayLabels = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.']
const selector = { allTags: [], anyTags: [], excludeTags: [], offerIds: [] }
// A minimum the order cannot reach while the guard holds makes the plan inadmissible.
const unreachableAmount = 1_000_000_000

type Clause = {
  text: string
  summary?: string
  rule?: Omit<GptDispatchCommercialRule, 'citationIds'>
}

function amount(cents: number, taxBasis: string) {
  return `${euro.format(cents / 100)} ${taxBasis === 'unknown' ? '(HT ou TTC non précisé)' : taxBasis}`
}

function rule(
  id: string,
  kind: 'minimum' | 'fee',
  value: number,
  when: GptDispatchCommercialRule['when'] = { anyOf: [] }
): Clause['rule'] {
  return {
    id,
    kind,
    scope: 'supplier',
    selector,
    when,
    basis: 'net',
    rate: 0,
    amount: value,
    quantity: 0,
    priority: 0,
    stacking: 'successive',
    exclusiveGroup: '',
    timing: { anchor: 'order', days: 0, certain: true }
  }
}

// Only these units count what the split orders (supplier packs); kg or bottles do not.
const packUnits = new Set(['article', 'colis', 'unite', 'item', 'produit', 'piece'])

function countsPacks(unit: string) {
  return packUnits.has(normalizeSupplierOrderCategory(unit).replace(/[sx]$/u, ''))
}

function requirementClause(requirement: PegolottiSupplierOrderRequirement, index: number): Clause {
  const { scope } = requirement
  const enforced = scope.kind === 'cart' && scope.fulfillment !== 'pickup'
  const quote = requirement.refinement ? ` (« ${requirement.refinement.quote} »)` : ''
  const source = ` Source : ${requirement.sourceUrl}${quote}.`
  if (requirement.kind === 'minimum-quantity') {
    const label = `${requirement.minimum} ${requirement.unit}`
    return enforced && countsPacks(requirement.unit)
      ? {
          text: `Minimum de commande : ${label} par commande.${source}`,
          summary: `Minimum ${label}`,
          rule: rule(`portail-minimum-${index}`, 'minimum', unreachableAmount, {
            anyOf: [
              { allOf: [{ metric: 'packs', op: 'lt', value: requirement.minimum, selector }] }
            ]
          })
        }
      : { text: `Minimum de ${label} vérifié dans le panier du portail.${source}` }
  }
  const label = amount(requirement.minimumCents, requirement.taxBasis ?? '')
  return enforced && requirement.taxBasis === 'HT'
    ? {
        text: `Minimum de commande : ${label} par commande.${source}`,
        summary: `Minimum ${label}`,
        rule: rule(`portail-minimum-${index}`, 'minimum', requirement.minimumCents / 100)
      }
    : { text: `Minimum de ${label.trim()} vérifié dans le panier du portail.${source}` }
}

function deliveryClauses(terms: PegolottiSupplierDeliveryTerms): Clause[] {
  const source = ` Source : ${terms.sourceUrl}.`
  const { deliveryFee: fee, freeDeliveryFrom: free } = terms
  const clauses: Clause[] = []
  if (fee) {
    const label = amount(fee.amountCents, fee.taxBasis)
    const freeHt = free?.taxBasis === 'HT' ? free : undefined
    const franco = free ? `, offerts à partir de ${amount(free.amountCents, free.taxBasis)}` : ''
    clauses.push({
      text: `Frais de livraison : ${label} par commande${franco}.${source}`,
      summary: `Port ${label}${free ? ` sous ${amount(free.amountCents, free.taxBasis)}` : ''}`,
      ...(fee.taxBasis === 'HT' &&
        (!free || freeHt) && {
          rule: rule(
            'portail-livraison',
            'fee',
            fee.amountCents / 100,
            freeHt
              ? {
                  anyOf: [
                    {
                      allOf: [
                        { metric: 'net_eur', op: 'lt', value: freeHt.amountCents / 100, selector }
                      ]
                    }
                  ]
                }
              : undefined
          )
        })
    })
  } else if (free) {
    const label = amount(free.amountCents, free.taxBasis)
    clauses.push({
      text: `Livraison offerte à partir de ${label}.${source}`,
      summary: `Franco ${label}`
    })
  }
  if (terms.deliveryWeekdays) {
    const days = pegolottiDeliveryWeekdays
      .flatMap((day, index) =>
        terms.deliveryWeekdays?.includes(day) ? [weekdayLabels[index]] : []
      )
      .join(', ')
    clauses.push({ text: `Jours de livraison : ${days}.${source}`, summary: `Livraison ${days}` })
  }
  if (terms.orderCutoff) {
    const { time, daysBeforeDelivery } = terms.orderCutoff
    const when = daysBeforeDelivery
      ? `${daysBeforeDelivery} jour(s) avant la livraison`
      : 'le jour même'
    clauses.push({
      text: `Commande à passer avant ${time}, ${when}.${source}`,
      summary: `Commande avant ${time}`
    })
  }
  for (const zone of terms.zoneMinimums ?? []) {
    clauses.push({
      text: `Minimum ${amount(zone.amountCents, zone.taxBasis)} pour la zone ${zone.zone}, vérifié dans le panier du portail.${source}`
    })
  }
  if (terms.modificationDeadline) {
    clauses.push({ text: `Modification de commande : ${terms.modificationDeadline}.${source}` })
  }
  // Zone terms and conflicting pages stay informative: the owner's delivery zone is not known here.
  for (const zone of terms.zones ?? []) {
    const parts = [
      zone.deliveryWeekdays &&
        `livraison ${pegolottiDeliveryWeekdays
          .flatMap((day, index) =>
            zone.deliveryWeekdays?.includes(day) ? [weekdayLabels[index]] : []
          )
          .join(', ')}`,
      zone.orderCutoff &&
        `commande avant ${zone.orderCutoff.time}${zone.orderCutoff.daysBeforeDelivery ? `, ${zone.orderCutoff.daysBeforeDelivery} jour(s) avant` : ''}`,
      zone.leadTime && `délai ${zone.leadTime}`,
      zone.deliveryFee &&
        `frais ${amount(zone.deliveryFee.amountCents, zone.deliveryFee.taxBasis)}${zone.deliveryFee.per ? ` par ${zone.deliveryFee.per}` : ''}`,
      zone.freeDeliveryFrom &&
        `franco ${amount(zone.freeDeliveryFrom.amountCents, zone.freeDeliveryFrom.taxBasis)}`,
      zone.minimumOrder &&
        `minimum ${amount(zone.minimumOrder.amountCents, zone.minimumOrder.taxBasis)}`
    ].filter(Boolean)
    if (parts.length) {
      clauses.push({
        text: `Zone ${zone.zone} : ${parts.join(' ; ')}. Source : ${zone.sourceUrl}.`
      })
    }
  }
  for (const conflict of terms.conflicts ?? []) {
    clauses.push({
      text: `Pages contradictoires sur ${conflict.field}${conflict.zone ? ` (${conflict.zone})` : ''} : ${conflict.values
        .map((value) => `« ${value.text} » (${value.sourceUrl})`)
        .join(' / ')}.`
    })
  }
  if (terms.review) {
    clauses.push({
      text: `Conditions de livraison ${terms.review.state === 'unreadable' ? 'illisibles' : 'non publiées'} : ${terms.review.reason} Sources : ${terms.review.sources.join(', ')}.`
    })
  }
  return clauses
}

// Connectors often file a whole-order minimum under the category they read it on; the owner decides.
export function withOwnerMinimumScope(
  terms: SupplierPortalOrderTerms | null,
  scope: PegolottiSupplierMinimumScope
): SupplierPortalOrderTerms | null {
  if (!terms || scope === 'category') {
    return terms
  }
  return {
    ...terms,
    requirements: terms.requirements.map((requirement) =>
      requirement.scope.kind === 'category'
        ? {
            ...requirement,
            scope: {
              kind: 'cart',
              ...(requirement.scope.fulfillment != null && {
                fulfillment: requirement.scope.fulfillment
              })
            }
          }
        : requirement
    )
  }
}

/** Conditions the connector read on the portal, priced like owner-declared conditions. */
export function portalObservedDispatchCondition(
  supplierId: PegolottiLiveSupplierId,
  terms: SupplierPortalOrderTerms | null,
  updatedAt: string
): DeclaredDispatchCondition {
  const requirements = terms?.requirements ?? []
  // An unread minimum is not an absent one: the quote says so instead of implying none.
  const unknownMinimum: Clause = {
    text: 'Minimum de commande non relevé par le connecteur : le panier du portail le vérifie avant le paiement.',
    summary: 'Minimum non relevé'
  }
  const clauses = [
    ...(requirements.length ? requirements.map(requirementClause) : [unknownMinimum]),
    ...(terms?.delivery ? deliveryClauses(terms.delivery) : [])
  ]
  const header =
    requirements.length || terms?.delivery
      ? 'Conditions de commande relevées par le connecteur sur le portail du fournisseur. Les remises et ristournes éventuelles ne sont pas connues.'
      : 'Aucune condition de commande relevée sur le portail du fournisseur.'
  const text = [header, ...clauses.map((clause) => clause.text)].join('\n')
  const blocks = Object.entries(commercialAgreementCitationsV7(text))
  const citation = (block: string) => blocks.flatMap(([id, value]) => (value === block ? [id] : []))
  const general = citation(header)
  const program: GptDispatchCommercialProgram = {
    supplier: supplierId,
    status: 'supported',
    generalCitationIds: general,
    unsupported: [],
    ambiguities: [],
    rebate: {
      basis: 'net',
      selector,
      timing: { anchor: 'order', days: 0, certain: true },
      citationIds: general
    },
    rules: clauses.flatMap((clause) =>
      clause.rule ? [{ ...clause.rule, citationIds: citation(clause.text) }] : []
    )
  }
  const summary = clauses.flatMap(({ summary: part }) => (part ? [part] : [])).join(' · ')
  return {
    supplierId,
    text,
    program,
    revision: 0,
    updatedAt,
    example: false,
    observedOnPortal: true,
    ...(summary && { summary })
  }
}
