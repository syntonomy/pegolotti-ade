import { expect, it } from 'vitest'
import { productReviewMayRetireChat } from './pegolotti-product-review-chat-renewal'

const host = (items: { from?: object; observedAt: number }[]) =>
  ({
    currentWork: async () => null,
    history: async () => ({
      ok: true,
      page: {
        items: items.map(({ from, observedAt }) => ({
          observedAt,
          body: { kind: 'message', role: 'user', blocks: [], ...(from && { from }) }
        })),
        queuedMessages: []
      }
    })
  }) as unknown as Parameters<typeof productReviewMayRetireChat>[0]

it('keeps the Products Agent chat while the owner talked in it recently', async () => {
  const now = 10 * 60 * 60_000
  const review = { from: { kind: 'agent' }, observedAt: now - 60_000 }
  expect(
    await productReviewMayRetireChat(host([{ observedAt: now - 5 * 60_000 }, review]), 'chat', now)
  ).toBe(false)
  expect(
    await productReviewMayRetireChat(
      host([{ observedAt: now - 2 * 60 * 60_000 }, review]),
      'chat',
      now
    )
  ).toBe(true)
})
