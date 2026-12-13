import type { PegolottiService } from '../pegolotti'
import { BotItemError } from './bot-item-error'
import type { BotItemsRemote } from './bot-items-ops'
import { withPegolottiProductProposalItem } from './pegolotti-product-proposal-item'
import {
  isThreeLineProductRequest,
  pegolottiProductProposalSummary,
  withOriginalRequestText
} from './pegolotti-product-proposal-summary'

type RewriteInputs = {
  proposals: Pick<
    PegolottiService['restaurantStore']['productProposals'],
    'publishedRequests' | 'review' | 'moveNativeVersion'
  >
  items: () => Pick<BotItemsRemote, 'get' | 'set'>
  isCurrent: () => boolean
  changed: (botId: string) => void
}

/**
 * Rewrites Products Agent requests still waiting in the long format into the three-line summary,
 * keeping their first text below it. Already rewritten requests are left as they are.
 */
export async function rewriteLegacyPegolottiProductRequests({
  proposals,
  items,
  isCurrent,
  changed
}: RewriteInputs): Promise<number> {
  let rewritten = 0
  for (const { uid, botId } of await proposals.publishedRequests()) {
    if (!isCurrent()) {
      return rewritten
    }
    await withPegolottiProductProposalItem(uid, async () => {
      const store = items()
      const item = await store.get(uid)
      if (
        !item ||
        item.ownerBotId !== botId ||
        item.status !== 'needs_you' ||
        !item.description?.trim() ||
        isThreeLineProductRequest(item.description)
      ) {
        return
      }
      const review = await proposals.review(uid)
      // Only candidates still waiting for the owner are summarized, an identity link first.
      const pending = (review?.candidates ?? [])
        .filter(({ decision }) => decision === 'pending')
        .sort((a, b) => Number(a.kind === 'alternative') - Number(b.kind === 'alternative'))
      if (!pending.length || !isCurrent()) {
        return
      }
      const productName = item.title.split(' · ').slice(1).join(' · ') || item.title
      const description = withOriginalRequestText(
        pegolottiProductProposalSummary(productName, pending, [], false),
        item.description
      )
      let outcome: Awaited<ReturnType<BotItemsRemote['set']>>
      try {
        outcome = await store.set(
          uid,
          { description },
          { kind: 'bot', botId, chatId: item.chatId },
          undefined,
          item.version
        )
      } catch (error) {
        if (error instanceof BotItemError && error.code === 'item_changed') {
          return
        }
        throw error
      }
      if (outcome.eventId === null) {
        return
      }
      // A text-only edit appends one event, so the item moves to the next version.
      await proposals.moveNativeVersion(uid, item.version, item.version + 1)
      rewritten += 1
      changed(botId)
    })
  }
  return rewritten
}
