import { z } from 'zod'
import { pegolottiConnectorIdSchema } from './pegolotti-supplier-id-schema'

const reason = z.string().trim().min(1).max(2000)
const dispatchId = z.string().regex(/^ctx_[a-f0-9]{12}$/)

export const pegolottiConnectorReviewInputSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiConnectorIdSchema,
  reason
})

export const pegolottiConnectorReviewLocalProofSchema = z.strictObject({
  taskId: z.string().regex(/^task_[a-f0-9]{12}$/),
  dispatchId,
  query: z.string().trim().min(1).max(120),
  scanId: z.uuid(),
  productIds: z.array(z.string().min(1).max(256)).max(10),
  observedAt: z.iso.datetime().max(40),
  commit: z.string().regex(/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/),
  origin: z.url({ protocol: /^https?$/ }).max(2048)
})

const provenance = {
  id: z.uuid(),
  reason,
  replacesDispatchId: dispatchId
}

export const pegolottiConnectorReviewNativeOriginSchema = z.strictObject({
  source: z.literal('agent'),
  proof: pegolottiConnectorReviewLocalProofSchema
})

export const pegolottiConnectorReviewProvenanceSchema = z.discriminatedUnion('source', [
  z.strictObject({
    ...provenance,
    source: z.literal('user'),
    replacesDispatchId: z.union([dispatchId, z.string().regex(/^bundled:task_[a-f0-9]{12}$/)])
  }),
  z.strictObject({ ...provenance, ...pegolottiConnectorReviewNativeOriginSchema.shape })
])

export type PegolottiConnectorReviewInput = z.infer<typeof pegolottiConnectorReviewInputSchema>
export type PegolottiConnectorReviewLocalProof = z.infer<
  typeof pegolottiConnectorReviewLocalProofSchema
>
export type PegolottiConnectorReviewNativeOrigin = z.infer<
  typeof pegolottiConnectorReviewNativeOriginSchema
>
export type PegolottiConnectorReviewProvenance = z.infer<
  typeof pegolottiConnectorReviewProvenanceSchema
>
