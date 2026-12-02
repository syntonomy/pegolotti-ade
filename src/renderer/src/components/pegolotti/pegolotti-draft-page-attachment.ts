import type { NativeChatComposerDraftImage } from '@/components/native-chat/drafts/native-chat-composer-draft-storage'
import { encodeBase64Bytes } from '@/lib/base64-bytes'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  AGENT_SESSION_ATTACHMENT_CHUNK_BYTES,
  agentSessionAttachmentUploadIdOfPath,
  type AgentSessionAttachmentUploadCommitResult,
  type AgentSessionAttachmentUploadStartResult
} from '../../../../shared/agent-session/agent-session-attachments'

const local = { kind: 'local' } as const

export async function attachPegolottiDraftPage(
  sessionId: string,
  page: number,
  image: Blob,
  assertCurrent: () => void
): Promise<NativeChatComposerDraftImage> {
  const { uploadId } = await callRuntimeRpc<AgentSessionAttachmentUploadStartResult>(
    local,
    'agentSessionAttachment.uploadStart',
    { sessionId, name: `Page-${page}.png`, byteLength: image.size }
  )
  try {
    for (let offset = 0; offset < image.size; offset += AGENT_SESSION_ATTACHMENT_CHUNK_BYTES) {
      assertCurrent()
      const chunk = new Uint8Array(
        await image.slice(offset, offset + AGENT_SESSION_ATTACHMENT_CHUNK_BYTES).arrayBuffer()
      )
      assertCurrent()
      await callRuntimeRpc(local, 'agentSessionAttachment.uploadAppend', {
        uploadId,
        offset,
        contentBase64: encodeBase64Bytes(chunk)
      })
    }
    assertCurrent()
    const attachment = await callRuntimeRpc<AgentSessionAttachmentUploadCommitResult>(
      local,
      'agentSessionAttachment.uploadCommit',
      { uploadId }
    )
    if (
      attachment.byteLength !== image.size ||
      agentSessionAttachmentUploadIdOfPath(attachment.path) !== uploadId
    ) {
      throw new Error('La pièce jointe n’a pas été confirmée par le poste.')
    }
    return { id: uploadId, path: attachment.path }
  } catch (error) {
    await callRuntimeRpc(local, 'agentSessionAttachment.uploadAbort', { uploadId }).catch(() => {})
    throw error
  }
}
