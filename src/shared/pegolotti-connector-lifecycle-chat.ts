import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'
import { pegolottiConnectorContentVersionSchema } from './pegolotti-connector-lifecycle'

export const PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL = 'preparer_action_connecteur'

export const pegolottiConnectorLifecycleChatInput = z.strictObject({
  fournisseur: z.string().trim().min(1).max(200),
  action: z.enum(['archiver', 'restaurer'])
})

const version = z.strictObject({
  dispatchId: z.string().min(1).max(200),
  commit: pegolottiConnectorContentVersionSchema,
  revision: z.int().nonnegative()
})
const active = z.strictObject({
  status: z.literal('active'),
  origin: z.url().max(2048).optional(),
  version,
  previous: version.omit({ revision: true }).optional()
})

export const pegolottiConnectorLifecycleChatCardSchema = z
  .strictObject({
    kind: z.literal('connector-lifecycle'),
    profileId: z.string().min(1).max(128),
    supplierId: pegolottiLiveSupplierIdSchema,
    supplierName: z.string().min(1).max(200),
    action: pegolottiConnectorLifecycleChatInput.shape.action,
    expected: z.discriminatedUnion('status', [
      active,
      z.strictObject({ status: z.literal('archived'), origin: z.url().max(2048) })
    ])
  })
  .refine(({ action, expected }) =>
    action === 'archiver'
      ? expected.status === 'active'
      : expected.status === 'archived' || Boolean(expected.previous)
  )

export type PegolottiConnectorLifecycleChatCard = z.infer<
  typeof pegolottiConnectorLifecycleChatCardSchema
>

export function readPegolottiConnectorLifecycleChatCard(
  text: string
): PegolottiConnectorLifecycleChatCard | undefined {
  if (text.length > 4096) {
    return undefined
  }
  try {
    return pegolottiConnectorLifecycleChatCardSchema.safeParse(JSON.parse(text)).data
  } catch {
    return undefined
  }
}
