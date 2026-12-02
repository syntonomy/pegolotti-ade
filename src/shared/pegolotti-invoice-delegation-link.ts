import { z } from 'zod'
import { isOrcaSessionId } from './agent-session/identity/orca-session-address'
import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiInvoiceDelegationChatResult } from './pegolotti-supplier-chat'

const orchestrationId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\w-]+$/)
export const pegolottiInvoiceDelegationRef = z.strictObject({
  profileId: z.string().min(1).max(128),
  runId: orchestrationId,
  taskId: orchestrationId,
  dispatchId: orchestrationId
})

export const pegolottiInvoiceDelegationLinkRequest = pegolottiInvoiceDelegationRef.extend({
  senderSessionId: z.uuid().refine(isOrcaSessionId)
})

export type PegolottiInvoiceDelegationLinkRequest = z.infer<
  typeof pegolottiInvoiceDelegationLinkRequest
>

export type PegolottiInvoiceDelegationLink = {
  sessionId: string
  worktreeId: string
  itemId: string
}

export const pegolottiNativeDelegationStatusRequest = pegolottiInvoiceDelegationLinkRequest.extend({
  kind: z.enum([
    'invoice-delegation',
    'order-delegation',
    'basket-delegation',
    'catalogue-delegation',
    'stock-delegation'
  ]),
  recipientSessionId: z.uuid().refine(isOrcaSessionId)
})

export type PegolottiNativeDelegationStatusRequest = z.infer<
  typeof pegolottiNativeDelegationStatusRequest
>
export type PegolottiNativeDelegationStatus = Pick<
  PegolottiInvoiceDelegationChatResult,
  'taskStatus' | 'dispatchStatus'
> & { worktreeId: string; result: string | null }

export type PegolottiInvoiceDelegationActivity = PegolottiInvoiceDelegationLinkRequest & {
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  recipientBotId: string
  recipientSessionId: string
  coordinatorSessionId: string
  observedAt?: number
  taskStatus: PegolottiInvoiceDelegationChatResult['taskStatus']
  dispatchStatus: NonNullable<PegolottiInvoiceDelegationChatResult['dispatchStatus']>
}

export type PegolottiInvoiceDelegationActivityUpdate = {
  profileId: string
  activity: PegolottiInvoiceDelegationActivity | null
}

export type PegolottiNativeDelegationApi = {
  invoiceDelegationLink(
    request: PegolottiInvoiceDelegationLinkRequest
  ): Promise<PegolottiInvoiceDelegationLink | null>
  nativeDelegationStatus(
    request: PegolottiNativeDelegationStatusRequest
  ): Promise<PegolottiNativeDelegationStatus | null>
  invoiceDelegationActivity(): Promise<PegolottiInvoiceDelegationActivityUpdate>
  onInvoiceDelegationRecorded(callback: (profileId: string) => void): () => void
}
