import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { messageWords } from '../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { PegolottiChatDraft } from '../../shared/pegolotti-chat-draft'

type ScreenDraft = PegolottiChatDraft & {
  sessionId: string
  isCurrent: () => boolean
}

export class PegolottiChatDraftContexts {
  readonly #drafts = new BoundedMap<string, ScreenDraft>({ maxEntries: 128 })

  register(entry: ScreenDraft): void {
    this.#drafts.set(JSON.stringify([entry.sessionId, entry.text]), entry)
  }

  forMessage(sessionId: string, message: AgentJournalMessageItem): string | null {
    if (message.role !== 'user') {
      return null
    }
    const body = `\n${messageWords(message).trim()}\n`
    const context = Array.from(this.#drafts.values())
      .filter(
        (entry) =>
          entry.sessionId === sessionId && body.includes(`\n${entry.text}\n`) && entry.isCurrent()
      )
      .map((entry) => `Question liée à l’écran : ${entry.text}\n${entry.context}`)
      .join('\n\n')
    return context || null
  }
}

export const pegolottiChatDraftContexts = new PegolottiChatDraftContexts()
