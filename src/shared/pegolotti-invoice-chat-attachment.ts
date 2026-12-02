import * as z from 'zod'
import { isOrcaSessionId } from './agent-session/identity/orca-session-address'

export const PEGOLOTTI_INVOICE_CHAT_ATTACHMENT_CAPABILITY =
  'agent-session.pegolotti-invoice-attachment.v1' as const

export const invoiceChatAttachmentOwnerSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  workspaceId: z.string().min(1).max(256),
  sessionId: z.string().refine(isOrcaSessionId)
})

export type InvoiceChatAttachmentOwner = z.infer<typeof invoiceChatAttachmentOwnerSchema>

export type PickedInvoiceChatAttachment = { path: string; grantId: string }

export type InvoiceChatAttachmentPicker = (
  input: InvoiceChatAttachmentOwner
) => Promise<PickedInvoiceChatAttachment | null>
