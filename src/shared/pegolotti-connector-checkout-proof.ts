import { z } from 'zod'
import { pegolottiConnectorCheckoutSchema } from './pegolotti-connector-checkout'

export const pegolottiConnectorCheckoutProofSchema = z
  .strictObject({
    eligible: z.boolean(),
    reviewObserved: z.boolean(),
    reviewVerified: z.boolean(),
    reviewPath: pegolottiConnectorCheckoutSchema.options[0].shape.reviewPath.optional(),
    finalNotCommitted: z.literal(true),
    blockingRequirements: z.array(z.string().min(1).max(240)).max(100)
  })
  .refine(
    (proof) =>
      !proof.reviewVerified || (proof.eligible && proof.reviewObserved && Boolean(proof.reviewPath))
  )

export type PegolottiConnectorCheckoutProof = z.infer<typeof pegolottiConnectorCheckoutProofSchema>
