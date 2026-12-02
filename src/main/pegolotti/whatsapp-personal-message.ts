import type { WAMessage } from '@whiskeysockets/baileys'

export const whatsappReplyPrefix = 'Pegolotti\n\n'

export function rememberWhatsAppMessage(ids: Set<string>, id: string): void {
  ids.add(id)
  if (ids.size > 512) {
    const first = ids.values().next().value
    if (first !== undefined) {
      ids.delete(first)
    }
  }
}

export function personalWhatsAppMessage(
  owner: { id?: string; lid?: string } | undefined,
  message: WAMessage,
  normalizeJid: (jid: string) => string,
  since: number
): { id: string; chat: string; text: string } | null {
  const { id, remoteJid: chat, fromMe } = message.key
  const timestamp = Number(message.messageTimestamp)
  if (
    !fromMe ||
    !id ||
    !chat ||
    !Number.isFinite(timestamp) ||
    timestamp < since ||
    !['@s.whatsapp.net', '@lid'].some((domain) => chat.endsWith(domain)) ||
    ![owner?.id, owner?.lid].some((jid) => jid && normalizeJid(jid) === normalizeJid(chat))
  ) {
    return null
  }

  const content = message.message
  const context = content?.extendedTextMessage?.contextInfo
  // Hermes PR #103290 identifies bot messages that can look like the owner's own chat.
  if (
    [
      message.key.remoteJidAlt,
      message.key.participant,
      message.key.participantAlt,
      message.botMessageInvokerJid,
      message.botTargetId
    ].some((jid) => jid?.endsWith('@bot')) ||
    message.is1PBizBotMessage ||
    message.isSupportAiMessage ||
    content?.botInvokeMessage ||
    content?.botTaskMessage ||
    content?.botForwardedMessage ||
    content?.richResponseMessage ||
    context?.botMessageSharingInfo
  ) {
    return null
  }
  const text = content?.conversation || content?.extendedTextMessage?.text
  return text?.trim() && !text.startsWith(whatsappReplyPrefix) ? { id, chat, text } : null
}
