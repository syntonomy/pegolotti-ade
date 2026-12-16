import { useSyncExternalStore } from 'react'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'

let conversations: readonly PegolottiConversation[] = []
const listeners = new Set<() => void>()

/** The conversation list reads every agent's chat; it shares the result so no other screen reads them again. */
export function publishPegolottiConversationActivity(next: readonly PegolottiConversation[]): void {
  conversations = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePegolottiConversationActivity(): readonly PegolottiConversation[] {
  return useSyncExternalStore(subscribe, () => conversations)
}
