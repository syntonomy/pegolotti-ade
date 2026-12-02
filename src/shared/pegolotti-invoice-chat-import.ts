import * as z from 'zod'
import type { PegolottiLiveSupplierId } from './pegolotti'
import {
  invoiceChatAttachmentOwnerSchema,
  type InvoiceChatAttachmentPicker
} from './pegolotti-invoice-chat-attachment'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL = 'preparer_import_facture_jointe'

const digest = z.string().regex(/^[a-f0-9]{64}$/u)

export const invoiceChatImportCandidateSchema = invoiceChatAttachmentOwnerSchema.extend({
  kind: z.literal('invoice-chat-import'),
  clientMessageId: z.string().min(1).max(256),
  expectedRevision: z.int().nonnegative(),
  fileName: z.string().min(1).max(240),
  sourceHash: digest
})

export const invoiceChatImportMessageSchema = invoiceChatAttachmentOwnerSchema.extend({
  itemId: z.string().min(1).max(2048),
  expectedRevision: invoiceChatImportCandidateSchema.shape.expectedRevision
})

export const invoiceChatImportConfirmationSchema = z.strictObject({
  source: invoiceChatImportCandidateSchema,
  supplierId: pegolottiLiveSupplierIdSchema,
  accountRevision: digest.nullable()
})

export type InvoiceChatImportCandidate = z.infer<typeof invoiceChatImportCandidateSchema>
export type InvoiceChatImportMessage = z.infer<typeof invoiceChatImportMessageSchema>
export type InvoiceChatImportConfirmation = z.infer<typeof invoiceChatImportConfirmationSchema>

export type InvoiceChatImportTarget = {
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  accountRevision: string | null
}

export type InvoiceChatImportReceipt = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
  invoiceId: string
  sourceHash: string
  status: 'imported' | 'already-imported'
}

export type InvoiceChatImportApi = {
  invoiceChatImportFromMessage?(
    message: InvoiceChatImportMessage
  ): Promise<InvoiceChatImportCandidate | null>
  invoiceChatImportTargets(source: InvoiceChatImportCandidate): Promise<InvoiceChatImportTarget[]>
  confirmInvoiceChatImport(input: InvoiceChatImportConfirmation): Promise<InvoiceChatImportReceipt>
}

export type PegolottiInvoiceChatApi = {
  pickInvoiceChatAttachment?: InvoiceChatAttachmentPicker
  invoiceChatImport?: InvoiceChatImportApi
}

export function readInvoiceChatImportCandidate(
  output: string
): InvoiceChatImportCandidate | undefined {
  try {
    return invoiceChatImportCandidateSchema.safeParse(JSON.parse(output)).data
  } catch {
    return undefined
  }
}
