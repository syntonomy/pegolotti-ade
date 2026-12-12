import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'

const OWNER_CONVERSATION_IDLE_MS = 30 * 60_000

/** The review retires the Products Agent's chat only once it is idle and the owner has stopped talking in it. */
export async function productReviewMayRetireChat(
  host: Pick<StructuredAgentSessionHost, 'currentWork' | 'history'>,
  sessionId: string,
  now = Date.now()
): Promise<boolean> {
  const [work, history] = await Promise.all([
    host.currentWork(sessionId),
    host.history({ sessionId, direction: 'tail' })
  ])
  if (
    work?.activeTurn() ||
    history.page.queuedMessages?.some((message) => message.state === 'waiting')
  ) {
    return false
  }
  const ownerMessage = history.page.items.findLast(
    ({ body }) => body.kind === 'message' && body.role === 'user' && !body.from && !body.origin
  )
  return !ownerMessage || now - ownerMessage.observedAt > OWNER_CONVERSATION_IDLE_MS
}
