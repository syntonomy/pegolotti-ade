import { z } from 'zod'
import { pegolottiConnectorCheckoutProofSchema } from './pegolotti-connector-checkout-proof'

const count = z.number().int().min(0).max(20_000)
export const pegolottiConnectorCartCatalogueSummarySchema = z.object({
  productCount: count,
  minQuantityKnownCount: count,
  quantityStepKnownCount: count,
  quantityConstraintsKnownCount: count,
  orderableQuantityConstraintsKnownCount: count,
  orderableCount: count,
  eligibleCount: count
})

export const pegolottiConnectorCartDiagnosticSchema = z.object({
  code: z.enum([
    'quantity-constraints-unverified',
    'no-orderable-reference',
    'no-eligible-reference',
    'catalogue-traversal-incomplete',
    'account-changed',
    'request-changed',
    'journal-scope-changed',
    'cart-capabilities-unavailable',
    'portal-context-missing',
    'baseline-recovery-mismatch',
    'tested-line-changed',
    'baseline-cart-changed',
    'cart-constraints-changed',
    'restoration-mismatch',
    'restored-candidate-mismatch',
    'checkout-qualification-required',
    'checkout-route-discovered',
    'checkout-review-unverified'
  ]),
  phase: z.enum([
    'account',
    'baseline-read',
    'baseline-recovery-read',
    'catalogue-read',
    'quantity-change',
    'minimum-quantity-planning',
    'minimum-quantity-change',
    'minimum-quantity-verification',
    'restore-read',
    'restore-write',
    'restore-verification',
    'restored-candidate-read',
    'checkout-qualification',
    'checkout-read'
  ]),
  catalogueRead: pegolottiConnectorCartCatalogueSummarySchema.optional(),
  checkout: pegolottiConnectorCheckoutProofSchema.optional()
})

export type ConnectorLiveCartCatalogueSummary = z.infer<
  typeof pegolottiConnectorCartCatalogueSummarySchema
>
export type ConnectorLiveCartNativeDiagnostic = z.infer<
  typeof pegolottiConnectorCartDiagnosticSchema
>
export type ConnectorLiveCartProbePhase = ConnectorLiveCartNativeDiagnostic['phase']
