import { connectorRouteOrigin } from '../../shared/pegolotti-connector-linked-site'
import { connectorCartRecoveryStatus } from '../../shared/pegolotti-connector-cart-recovery'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type {
  ConnectorWorkflowOwner,
  ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import { connectorWorkflowDigest } from './connector-workflow-digest'

export type ConnectorCartReviewInput = {
  classification: 'absent' | 'envoi-direct'
  sources: { path: string; digest: string }[]
  reason: string
}
export const connectorQualificationDiscoveryRoles = (record: ConnectorWorkflowRecord) => [
  'account',
  'catalogue',
  ...(record.cartQualificationRequired ? ['cart'] : [])
]
const sameOwner = (left: ConnectorWorkflowOwner, right: ConnectorWorkflowOwner) =>
  left.dispatchId === right.dispatchId &&
  left.sessionId === right.sessionId &&
  left.fence === right.fence
export const connectorCartReviewDigest = ({
  classification,
  sources,
  reason
}: ConnectorCartReviewInput) => connectorWorkflowDigest({ classification, sources, reason })

export function connectorCartQualificationIssue(
  record: ConnectorWorkflowRecord | null,
  manifest: PegolottiConnectorManifest,
  owner: ConnectorWorkflowOwner
): ConnectorManifestIssue | null {
  const issue = (code: string, message: string): ConnectorManifestIssue => ({
    path: ['cart'],
    code,
    message
  })
  const required = () =>
    issue(
      'cart-qualification-required',
      'Examine le parcours panier ou nouvelle commande et conserve sa qualification sourcée avant de poursuivre.'
    )
  if (!record || record.origin !== manifest.origin || !sameOwner(record.owner, owner)) {
    return required()
  }
  const cart = record.roles.find(({ role }) => role === 'cart')
  const discovery = cart?.steps.find(({ phase }) => phase === 'decouvrir')
  const cartOrigin = manifest.version === 1 ? connectorRouteOrigin(manifest, 'cart') : undefined
  if (discovery?.state === 'verified') {
    // A cart served by a linked shop must have been read on that same shop.
    if (
      manifest.routes.cart &&
      cartOrigin &&
      cartOrigin !== manifest.origin &&
      !record.observedPaths?.includes(cartOrigin + manifest.routes.cart)
    ) {
      return required()
    }
    return manifest.routes.cart
      ? null
      : issue(
          'observed-capability-omitted',
          'Le panier observé doit conserver sa route et sa recette réelle.'
        )
  }
  const review = record.cartQualification
  if (
    discovery?.state !== 'unsupported' ||
    !review ||
    !sameOwner(review.owner, owner) ||
    review.source !== 'agent-review' ||
    cart?.evidenceDigest !== connectorCartReviewDigest(review) ||
    !review.sources.every(({ path }) => record.observedPaths?.includes(path))
  ) {
    return required()
  }
  return manifest.routes.cart
    ? issue(
        'cart-qualification-conflict',
        'La route panier déclarée contredit la revue du parcours de commande.'
      )
    : null
}

export function invalidateConnectorCartReview(record: ConnectorWorkflowRecord): void {
  if (!record.cartQualification) {
    return
  }
  const cart = record.roles.find(({ role }) => role === 'cart')
  if (cart?.steps.some((step) => step.phase === 'decouvrir' && step.state === 'unsupported')) {
    delete cart.evidenceDigest
    for (const step of cart.steps) {
      Object.assign(step, {
        state: step.phase === 'decouvrir' ? 'ready' : 'locked',
        blockedBy: step.phase === 'decouvrir' ? [] : ['decouvrir']
      })
      delete step.proofKind
      delete step.diagnosticCode
    }
  }
  delete record.cartQualification
}

export function connectorCartQualificationSummary(record: ConnectorWorkflowRecord) {
  return {
    ...connectorCartRecoveryStatus(record.cartRecovery),
    ...(record.cartQualificationRequired && { cartQualificationRequired: true as const }),
    ...(record.cartQualification && {
      cartQualification: {
        ...record.cartQualification,
        owner: { ...record.cartQualification.owner },
        sources: record.cartQualification.sources.map((source) => ({ ...source }))
      }
    })
  }
}
