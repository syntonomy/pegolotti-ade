// A business event Pegolotti posts in a conversation: the person sees it, the agent never receives it.
import type {
  AgentJournalItemBody,
  AgentJournalPlainStatusItem
} from './agent-session/journal/agent-session-journal-types'
import {
  readPegolottiSupplierChatResult,
  type PegolottiSupplierChatResult
} from './pegolotti-supplier-chat'

export const PEGOLOTTI_CONVERSATION_EVENT_PRESENTATION = 'pegolotti-event'

export type PegolottiConversationEventNote = {
  /** Stable per event: posting it again revises the note in place. */
  id: string
  at: number
  text: string
  card?: PegolottiSupplierChatResult
}

export function pegolottiConversationEventClientMessageId(id: string): string {
  return `pegolotti-event:${id}`
}

export function pegolottiConversationEventBody(
  note: PegolottiConversationEventNote
): AgentJournalPlainStatusItem & { pegolottiEvent: PegolottiConversationEventNote } {
  return {
    kind: 'status',
    text: note.text,
    presentation: PEGOLOTTI_CONVERSATION_EVENT_PRESENTATION,
    pegolottiEvent: note
  }
}

/** The event on a journal item, or null when it carries none. */
export function pegolottiConversationEventOf(
  body: AgentJournalItemBody
): PegolottiConversationEventNote | null {
  if (!('pegolottiEvent' in body)) {
    return null
  }
  const value: unknown = body.pegolottiEvent
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const note: Record<string, unknown> = { ...value }
  if (typeof note.id !== 'string' || typeof note.at !== 'number' || typeof note.text !== 'string') {
    return null
  }
  const card = readPegolottiSupplierChatResult(note.card)
  return { id: note.id, at: note.at, text: note.text, ...(card ? { card } : {}) }
}
