import { z } from 'zod'
import { pegolottiConnectorIdSchema } from './pegolotti-supplier-id-schema'

const reason = z.string().trim().min(1).max(2000)
const dispatchId = z.string().regex(/^ctx_[a-f0-9]{12}$/)

export const pegolottiConnectorReviewInputSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiConnectorIdSchema,
  reason
})

export const pegolottiConnectorReviewProvenanceSchema = z.strictObject({
  id: z.uuid(),
  source: z.literal('user'),
  reason,
  replacesDispatchId: dispatchId
})

export type PegolottiConnectorReviewInput = z.infer<typeof pegolottiConnectorReviewInputSchema>
export type PegolottiConnectorReviewProvenance = z.infer<
  typeof pegolottiConnectorReviewProvenanceSchema
>
