import * as z from 'zod'
import {
  pegolottiSupplierOrderConditionSchema,
  type PegolottiSupplierOrderCondition
} from './pegolotti-supplier-order-conditions'
import {
  deliveryTermsSources,
  type PegolottiSupplierDeliveryTerms
} from './pegolotti-supplier-delivery-terms'

const runtimeFields = { blocksCheckout: true, observedAt: true, message: true } as const

export const pegolottiSupplierOrderRequirementSchema = z.discriminatedUnion('kind', [
  pegolottiSupplierOrderConditionSchema.options[0].omit({ ...runtimeFields, current: true }),
  pegolottiSupplierOrderConditionSchema.options[1].omit({ ...runtimeFields, currentCents: true })
])

export const pegolottiSupplierOrderRequirementsSchema = z
  .array(pegolottiSupplierOrderRequirementSchema)
  .max(100)
  .refine((rules) => new Set(rules.map(({ id }) => id)).size === rules.length)

export type PegolottiSupplierOrderRequirement = z.infer<
  typeof pegolottiSupplierOrderRequirementSchema
>

export function normalizeSupplierOrderCategory(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
}

export function supplierOrderRequirementIdentity(rule: PegolottiSupplierOrderRequirement): string {
  const { scope } = rule
  const source = new URL(rule.sourceUrl)
  return JSON.stringify([
    rule.kind,
    source.origin + source.pathname.replace(/\/$/u, ''),
    rule.kind === 'minimum-quantity'
      ? normalizeSupplierOrderCategory(rule.unit)
      : [rule.currency, rule.taxBasis],
    scope.kind,
    scope.category && normalizeSupplierOrderCategory(scope.category),
    scope.productIds?.toSorted(),
    scope.fulfillment,
    scope.kind === 'unknown'
      ? rule.kind === 'minimum-quantity'
        ? rule.minimum
        : rule.minimumCents
      : undefined
  ])
}

// Only these units count what the split orders (supplier packs); kg or bottles do not.
const packUnits = new Set(['article', 'colis', 'unite', 'item', 'produit', 'piece'])

export function supplierOrderUnitCountsPacks(unit: string): boolean {
  return packUnits.has(normalizeSupplierOrderCategory(unit).replace(/[sx]$/u, ''))
}

function equivalenceKey(
  rule: PegolottiSupplierOrderRequirement,
  scope: PegolottiSupplierOrderRequirement['scope']
): string {
  return JSON.stringify([
    rule.kind,
    rule.kind === 'minimum-quantity'
      ? [
          rule.minimum,
          supplierOrderUnitCountsPacks(rule.unit) ? '' : normalizeSupplierOrderCategory(rule.unit)
        ]
      : [rule.minimumCents, rule.currency, rule.taxBasis],
    scope.kind,
    scope.category && normalizeSupplierOrderCategory(scope.category),
    scope.productIds?.toSorted(),
    scope.fulfillment ?? null
  ])
}

/** One constraint read on several pages (or filed under a category) yields one group, cart first. */
export function groupEquivalentSupplierOrderRequirements(
  rules: readonly PegolottiSupplierOrderRequirement[]
): PegolottiSupplierOrderRequirement[][] {
  const cartKey = (rule: PegolottiSupplierOrderRequirement) =>
    equivalenceKey(rule, {
      kind: 'cart',
      ...(rule.scope.fulfillment != null && { fulfillment: rule.scope.fulfillment })
    })
  const cartKeys = new Set(
    rules.flatMap((rule) => (rule.scope.kind === 'cart' ? [cartKey(rule)] : []))
  )
  const groups = new Map<string, PegolottiSupplierOrderRequirement[]>()
  for (const rule of rules) {
    const key =
      rule.scope.kind === 'category' && cartKeys.has(cartKey(rule))
        ? cartKey(rule)
        : equivalenceKey(rule, rule.scope)
    groups.set(key, [...(groups.get(key) ?? []), rule])
  }
  return [...groups.values()].map((group) =>
    group.toSorted((a, b) => Number(b.scope.kind === 'cart') - Number(a.scope.kind === 'cart'))
  )
}

export function supplierOrderRequirementEvidence(
  requirement: PegolottiSupplierOrderRequirement
): PegolottiSupplierOrderRequirement | null {
  const url = URL.parse(requirement.sourceUrl)
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    return null
  }
  const { scope } = requirement
  const base = {
    id: requirement.id,
    sourceUrl: url.origin + url.pathname,
    scope: {
      kind: scope.kind,
      ...(scope.category !== undefined && { category: scope.category }),
      ...(scope.productIds !== undefined && { productIds: scope.productIds }),
      ...(scope.fulfillment != null && { fulfillment: scope.fulfillment })
    },
    ...(requirement.refinement && {
      refinement: { from: requirement.refinement.from, quote: requirement.refinement.quote }
    })
  }
  return requirement.kind === 'minimum-quantity'
    ? { ...base, kind: requirement.kind, minimum: requirement.minimum, unit: requirement.unit }
    : {
        ...base,
        kind: requirement.kind,
        minimumCents: requirement.minimumCents,
        currency: requirement.currency,
        taxBasis: requirement.taxBasis
      }
}

export function supplierOrderConditionRequirement(
  condition: PegolottiSupplierOrderCondition
): PegolottiSupplierOrderRequirement | null {
  if (condition.kind === 'portal-blocker') {
    return null
  }
  const requirement =
    condition.kind === 'minimum-quantity'
      ? pegolottiSupplierOrderRequirementSchema.options[0].strip().parse(condition)
      : pegolottiSupplierOrderRequirementSchema.options[1].strip().parse(condition)
  return supplierOrderRequirementEvidence(requirement)
}

export function validateSupplierOrderRequirementSources(
  {
    orderRequirements,
    deliveryTerms,
    origin
  }: {
    orderRequirements?: readonly PegolottiSupplierOrderRequirement[]
    deliveryTerms?: PegolottiSupplierDeliveryTerms
    origin: string
  },
  context: z.RefinementCtx
): void {
  const portalSource = (sourceUrl: string) => {
    const url = URL.parse(sourceUrl)
    return Boolean(url && url.origin === origin && !url.username && !url.password && !url.hash)
  }
  orderRequirements?.forEach((rule, index) => {
    if (!portalSource(rule.sourceUrl)) {
      context.addIssue({
        code: 'custom',
        path: ['orderRequirements', index, 'sourceUrl'],
        message: 'La condition de commande doit provenir du portail fournisseur.'
      })
    }
  })
  if (deliveryTermsSources(deliveryTerms).some((source) => !portalSource(source))) {
    context.addIssue({
      code: 'custom',
      path: ['deliveryTerms', 'sourceUrl'],
      message: 'Les conditions de livraison doivent provenir du portail fournisseur.'
    })
  }
}
