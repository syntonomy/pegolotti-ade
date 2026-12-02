import { ChunkedUploadRegistry } from './chunked-upload-registry'
import type {
  InvoiceChatAttachmentAdmission,
  InvoiceChatAttachmentProof
} from './pegolotti-invoice-attachment-proof'

const GRANT_TTL_MS = 15 * 60_000
const grants = new ChunkedUploadRegistry<{
  proof: InvoiceChatAttachmentProof
  expiresAt: number
  isCurrent: () => boolean
}>({
  ttlMs: GRANT_TTL_MS,
  maxConcurrent: 8,
  notFoundMessage: 'Ce PDF ne peut plus être joint à ce canal Factures.',
  tooManyMessage: 'Terminez vos sélections de PDF avant d’en ajouter une.'
})

export function issueInvoiceChatAttachmentGrant(
  proof: Omit<InvoiceChatAttachmentProof, 'grantId'>,
  isCurrent: () => boolean
): string {
  return grants.create((grantId) => ({
    expiresAt: Date.now() + GRANT_TTL_MS,
    isCurrent,
    proof: { ...proof, grantId }
  }))
}

export function resolveInvoiceChatAttachmentGrant(
  grantId: string,
  sessionId: string
): InvoiceChatAttachmentAdmission['resolved'] {
  const entry = grants.peek(grantId)
  return entry?.proof.sessionId === sessionId && entry.isCurrent()
    ? { proof: entry.proof, expiresAt: entry.expiresAt }
    : undefined
}

export function releaseInvoiceChatAttachmentGrant(grantId: string): void {
  grants.delete(grantId)
}
