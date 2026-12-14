import type { Root } from 'hast'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import {
  supplierOrderRequirementEvidence,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import { connectorRequirementCovers } from './connector-observed-requirement-refinement'
import { attribute, elements } from './supplier-html'

export class ConnectorObservedManifestOmissions extends Error {
  constructor(readonly issues: ConnectorManifestIssue[]) {
    super('Des capacités observées ne sont pas couvertes par le connecteur.')
  }
}

export type ConnectorObservedCapability =
  | 'photos'
  | 'minQuantity'
  | 'quantityStep'
  | 'stock'
  | 'cart'
  | 'checkout'
  | 'orderRequirements'
  | 'deliveryTerms'
export type ConnectorCapabilityEvidence = {
  capability: ConnectorObservedCapability
  state: 'verified' | 'unsupported' | 'not-discovered'
  source: string
  reason?: string
  requirements?: PegolottiSupplierOrderRequirement[]
  messages?: Record<string, string>
}

export function observeConnectorPageCapabilities(
  document: Root,
  source: string,
  page: string | null
) {
  return [
    ...observeConnectorProductCapabilities(document, source),
    ...(page === 'cart'
      ? [{ capability: 'cart' as const, state: 'verified' as const, source }]
      : [])
  ]
}

export function observeConnectorProductCapabilities(document: Root, source: string) {
  const found = new Set<ConnectorObservedCapability>()
  const products = elements(
    document,
    (node) =>
      (node.tagName === 'article' && attribute(node, 'data-id-product') !== null) ||
      (node.tagName === 'form' && attribute(node, 'id') === 'add-to-cart-or-refresh')
  )
  for (const product of products) {
    for (const input of elements(product, (node) => node.tagName === 'input')) {
      if (attribute(input, 'name') !== 'qty') {
        continue
      }
      for (const [field, capability] of [
        ['min', 'minQuantity'],
        ['step', 'quantityStep']
      ] as const) {
        if (Number(attribute(input, field)) > 0) {
          found.add(capability)
        }
      }
    }
    if (
      elements(product, (node) => node.tagName === 'img' && Boolean(attribute(node, 'src'))).length
    ) {
      found.add('photos')
    }
  }
  return [...found].map((capability): ConnectorCapabilityEvidence => ({
    capability,
    state: 'verified',
    source
  }))
}

function projects(value: unknown, field: string): boolean {
  if (!value || typeof value !== 'object') {
    return false
  }
  return Object.entries(value).some(([key, child]) => key === field || projects(child, field))
}

export function connectorObservedCapabilityIssues(
  manifest: PegolottiConnectorManifest,
  evidence: readonly ConnectorCapabilityEvidence[],
  live?: PegolottiConnectorLiveReadProof
): ConnectorManifestIssue[] {
  const catalogue = manifest.version === 1 ? manifest.responses?.catalogue : undefined
  const script = manifest.version === 2 || manifest.programs?.catalogue || manifest.programs?.offer
  const requirements = connectorObservedOrderRequirements(evidence, live)
  const messages = connectorObservedRequirementMessages(evidence)
  const covered = (known: PegolottiSupplierOrderRequirement) =>
    manifest.orderRequirements?.some((candidate) => {
      const rule = supplierOrderRequirementEvidence(candidate)
      return rule && connectorRequirementCovers(rule, known, messages.get(known.id))
    })
  const unconfirmed = requirements.filter(
    (known) =>
      known.scope.kind === 'unknown' &&
      !covered(known) &&
      manifest.orderRequirements?.some((candidate) => {
        const rule = supplierOrderRequirementEvidence(candidate)
        return rule && connectorRequirementCovers({ ...rule, scope: known.scope }, known, undefined)
      })
  )
  const checkout = live?.checkout
  const supports = (capability: ConnectorObservedCapability) => {
    switch (capability) {
      case 'cart':
        return Boolean(manifest.routes.cart && (!live || live.cartRead))
      case 'checkout':
        // Unverified keeps the capability; the cart probe gates it on a restored minimum-only block.
        return (
          manifest.checkout?.state === 'supported' ||
          (manifest.checkout?.state === 'unverified' &&
            (!checkout ||
              (!checkout.eligible &&
                !checkout.reviewObserved &&
                checkout.blockingRequirements.length > 0)))
        )
      case 'orderRequirements':
        return (
          Boolean(
            manifest.orderRequirements?.length ||
            manifest.version === 2 ||
            manifest.programs?.orderConditions
          ) && requirements.every(covered)
        )
      case 'deliveryTerms':
        return Boolean(manifest.deliveryTerms)
      case 'photos':
        return Boolean(
          (script || projects(catalogue, 'imageUrl')) && (!live || live.catalogueRead?.imageUrls)
        )
      case 'minQuantity':
        return Boolean(
          (script || projects(catalogue, capability)) && (!live || live.catalogueRead?.minimums)
        )
      case 'quantityStep':
        return Boolean(
          (script || projects(catalogue, capability)) &&
          (!live || live.catalogueRead?.quantitySteps)
        )
      case 'stock':
        return Boolean(
          (script || projects(catalogue, 'stockEvidence')) &&
          (!live || live.catalogueRead?.stockEvidence)
        )
    }
  }
  return [
    ...new Set(
      evidence
        .filter((entry) => entry.state === 'verified')
        .map((entry) => entry.capability)
        .concat(requirements.length ? ['orderRequirements'] : [])
    )
  ]
    .filter((capability) => !supports(capability))
    .flatMap((capability): ConnectorManifestIssue[] =>
      capability === 'orderRequirements' &&
      unconfirmed.length &&
      requirements.every((known) => covered(known) || unconfirmed.includes(known))
        ? unconfirmed.map((known) => ({
            path: ['orderRequirements', known.id],
            code: 'observed-requirement-scope-unconfirmed',
            message:
              'Cette condition observée garde son montant, son unité et sa source. Une portée inconnue ne se précise que par refinement {from:"unknown-scope", quote} citant mot pour mot la phrase observée (portal.orderRequirements[].message) qui justifie cart ou la catégorie.'
          }))
        : [
            {
              path: [capability],
              code: 'observed-capability-omitted',
              message:
                capability === 'checkout'
                  ? 'La validation de commande a été observée. Déclare checkout supported avec la revue vérifiée, ou unverified avec sa cause quand la sonde restaurée reste bloquée par un minimum ; unavailable ou une omission sont refusés.'
                  : capability === 'deliveryTerms'
                    ? 'Une page lue publie des conditions de livraison (deliveryText). Reporte-les dans deliveryTerms avec leurs sources, en zones ou conflicts si besoin, ou déclare deliveryTerms.review sourcée si rien d’utilisable n’est publié.'
                    : `La capacité ${capability} a été observée. Conserve sa lecture et sa preuve au lieu de la retirer pour réussir la recette.`
            }
          ]
    )
}

export function connectorObservedRequirementMessages(
  evidence: readonly ConnectorCapabilityEvidence[]
): Map<string, string> {
  return new Map(
    evidence.flatMap((entry) =>
      entry.state === 'verified' && entry.capability === 'orderRequirements'
        ? Object.entries(entry.messages ?? {})
        : []
    )
  )
}

export function connectorObservedOrderRequirementReport(
  evidence: readonly ConnectorCapabilityEvidence[],
  live?: PegolottiConnectorLiveReadProof
) {
  const messages = connectorObservedRequirementMessages(evidence)
  return connectorObservedOrderRequirements(evidence, live).map((rule) => {
    const message = messages.get(rule.id)
    return message ? { ...rule, message } : rule
  })
}

export function connectorObservedOrderRequirements(
  evidence: readonly ConnectorCapabilityEvidence[],
  live?: PegolottiConnectorLiveReadProof
): PegolottiSupplierOrderRequirement[] {
  const known = [
    ...evidence
      .filter((entry) => entry.state === 'verified' && entry.capability === 'orderRequirements')
      .flatMap((entry) => entry.requirements ?? []),
    ...(live?.orderRequirements ?? [])
  ].flatMap((rule) => {
    const safe = supplierOrderRequirementEvidence(rule)
    return safe ? [safe] : []
  })
  return [
    ...new Map(
      known.map((rule) => [
        JSON.stringify([
          rule.kind,
          rule.sourceUrl,
          rule.scope,
          rule.kind === 'minimum-quantity' ? rule.unit : [rule.currency, rule.taxBasis],
          rule.scope.kind === 'unknown'
            ? rule.kind === 'minimum-quantity'
              ? rule.minimum
              : rule.minimumCents
            : undefined
        ]),
        rule
      ])
    ).values()
  ]
}
