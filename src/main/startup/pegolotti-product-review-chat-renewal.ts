const OWNER_CONVERSATION_IDLE_MS = 30 * 60_000

type ProductReviewChatHost = {
  currentWork(sessionId: string): Promise<{ activeTurn(): unknown } | null | undefined>
  history(request: { sessionId: string; direction: 'tail' }): Promise<{
    page: {
      queuedMessages?: readonly { state: string }[] | null
      items: readonly {
        observedAt: number
        body: { kind: string; role?: string; from?: unknown; origin?: unknown }
      }[]
    }
  }>
}

/** The review retires the Products Agent's chat only once it is idle and the owner has stopped talking in it. */
export async function productReviewMayRetireChat(
  host: ProductReviewChatHost,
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
