import { extname } from 'node:path'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { sanitizeAgentSessionAttachmentName } from '../../../shared/agent-session/agent-session-attachments'
import { nativeChatTextAttachmentParts } from '../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import type { InvoiceChatAttachmentOwner } from '../../../shared/pegolotti-invoice-chat-attachment'
import {
  isAgentSessionAttachmentUploadId,
  parseAgentSessionAttachmentStorePath
} from './agent-session-attachment-references'

export type InvoiceChatAttachmentProof = Readonly<
  InvoiceChatAttachmentOwner & {
    grantId: string
    uploadId: string
    name: string
    sourceHash: string
  }
>

export type InvoiceChatAttachmentAdmission = {
  grantId: string
  resolved?: { proof: InvoiceChatAttachmentProof; expiresAt: number }
}

export function messageNamesInvoiceChatAttachment(
  root: string,
  body: AgentJournalMessageItem,
  proof: InvoiceChatAttachmentProof
): boolean {
  if (
    body.role !== 'user' ||
    body.from ||
    body.command ||
    body.sentAs ||
    !isAgentSessionAttachmentUploadId(proof.uploadId) ||
    sanitizeAgentSessionAttachmentName(proof.name) !== proof.name ||
    extname(proof.name).toLowerCase() !== '.pdf' ||
    !/^[a-f0-9]{64}$/u.test(proof.sourceHash)
  ) {
    return false
  }
  const names = new Set<string>()
  for (const block of body.blocks) {
    if (block.type !== 'text') {
      continue
    }
    const parts = nativeChatTextAttachmentParts(
      block.text,
      true,
      (path) => parseAgentSessionAttachmentStorePath(root, path)?.uploadId === proof.uploadId
    )
    for (const { path } of parts) {
      const file = path && parseAgentSessionAttachmentStorePath(root, path)
      if (file) {
        names.add(file.name)
      }
    }
  }
  return names.size === 1 && names.has(proof.name)
}
