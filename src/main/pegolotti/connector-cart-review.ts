import {
  connectorCartQualificationSchema,
  type ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import {
  connectorCartReviewDigest,
  type ConnectorCartReviewInput
} from './connector-cart-qualification'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { connectorWorkflowRole } from './connector-workflow-plan'
import { connectorWorkflowDigest } from './connector-workflow-digest'

export async function recordConnectorCartReview(
  context: ConnectorWorkflowContext,
  input: ConnectorCartReviewInput
): Promise<ConnectorWorkflowRecord> {
  const review = connectorCartQualificationSchema.parse({
    ...input,
    source: 'agent-review',
    owner: context.owner,
    reviewedAt: Date.now()
  })
  return mutateConnectorWorkflow(context, (record) => {
    const cart = connectorWorkflowRole(record, 'cart')
    if (cart.steps.some((step) => step.phase === 'decouvrir' && step.state === 'verified')) {
      throw new Error('observed-cart-cannot-be-downgraded')
    }
    if (record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')) {
      throw new Error('cart-restoration-unverified')
    }
    if (
      new Set(review.sources.map(({ path }) => path)).size !== review.sources.length ||
      !review.sources.every(({ path }) => record.observedPaths?.includes(path))
    ) {
      throw new Error('cart-review-source-unobserved')
    }
    record.cartQualification = review
    cart.evidenceDigest = connectorCartReviewDigest(review)
    cart.implementation = 'native'
    cart.implementationHash = connectorWorkflowDigest({ role: 'cart', review })
    delete cart.fixtureHash
    for (const step of cart.steps) {
      Object.assign(step, { state: 'unsupported', blockedBy: [], proofKind: 'native-observation' })
      delete step.diagnosticCode
    }
    const discovery = record.steps.find(({ phase }) => phase === 'decouvrir')
    if (discovery?.diagnosticCode === 'cart-qualification-required') {
      Object.assign(discovery, { state: 'ready', blockedBy: [] })
      delete discovery.diagnosticCode
    }
  })
}
