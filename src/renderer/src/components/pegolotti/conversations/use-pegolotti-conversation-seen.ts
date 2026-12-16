import { useEffect, useMemo, useState } from 'react'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'

type Seen = Readonly<Record<string, number>>

function readSeen(key: string): Seen {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    return typeof value === 'object' && value !== null
      ? Object.fromEntries(
          Object.entries(value).filter(
            (entry): entry is [string, number] => typeof entry[1] === 'number'
          )
        )
      : {}
  } catch {
    return {}
  }
}

/** Marks a conversation unread when it moved since the person last had it open on this computer:
 *  the host's own unread only follows agent turns, not the events Pegolotti posts. */
export function usePegolottiConversationSeen(
  profileId: string | null,
  conversations: readonly PegolottiConversation[],
  activeBotId: string | undefined
): readonly PegolottiConversation[] {
  const key = `pegolotti.conversations.seen:${profileId ?? ''}`
  const [seen, setSeen] = useState<Seen>(() => readSeen(key))
  useEffect(() => setSeen(readSeen(key)), [key])

  // A conversation first met is read as it stands; the open one is read as it moves.
  const moved = useMemo(
    () =>
      conversations.filter(
        ({ botId, lastActiveAt }) =>
          seen[botId] === undefined || (botId === activeBotId && seen[botId] < lastActiveAt)
      ),
    [conversations, activeBotId, seen]
  )
  useEffect(() => {
    if (moved.length === 0) {
      return
    }
    const next = {
      ...seen,
      ...Object.fromEntries(moved.map(({ botId, lastActiveAt }) => [botId, lastActiveAt]))
    }
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Unread marks then last for this window only.
    }
    setSeen(next)
  }, [moved, seen, key])

  return useMemo(
    () =>
      conversations.map((conversation) =>
        !conversation.unread &&
        conversation.botId !== activeBotId &&
        conversation.lastActiveAt > (seen[conversation.botId] ?? Infinity)
          ? { ...conversation, unread: true }
          : conversation
      ),
    [conversations, activeBotId, seen]
  )
}
