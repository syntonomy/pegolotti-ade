import type { PegolottiService } from '../pegolotti'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { BotItemError } from './bot-item-error'
import type { BotItemsRemote } from './bot-items-ops'
import {
  pegolottiProductProposalUid,
  withPegolottiProductProposalItem
} from './pegolotti-product-proposal-item'

export const automaticProductMatchNote =
  'Les rapprochements documentés ont été appliqués automatiquement dans Mon magasin.'

type CompletionInputs = {
  proposals: Pick<
    PegolottiService['restaurantStore']['productProposals'],
    'pendingNativeItems' | 'completion' | 'synchronized'
  >
  items: () => Pick<BotItemsRemote, 'get' | 'set'>
  isCurrent: () => boolean
  changed: (botId: string) => void
}

export async function completePegolottiProductProposals(
  { proposals, items, isCurrent, changed }: CompletionInputs,
  productId?: string
): Promise<void> {
  for (const uid of await proposals.pendingNativeItems(productId)) {
    if (!isCurrent()) {
      return
    }
    await withPegolottiProductProposalItem(uid, async () => {
      if (!isCurrent()) {
        return
      }
      const completion = await proposals.completion(uid)
      if (!isCurrent() || !completion) {
        return
      }
      const store = items()
      const item = await store.get(uid)
      if (!isCurrent()) {
        return
      }
      if (
        item?.ownerBotId === completion.botId &&
        uid === pegolottiProductProposalUid(completion.botId, completion.productId) &&
        item.status === 'needs_you' &&
        item.version === completion.nativeVersion
      ) {
        try {
          await store.set(
            uid,
            { status: 'done', note: automaticProductMatchNote },
            { kind: 'bot', botId: completion.botId, chatId: item.chatId },
            undefined,
            completion.nativeVersion
          )
          if (isCurrent()) {
            changed(completion.botId)
          }
        } catch (error) {
          if (!(error instanceof BotItemError) || error.code !== 'item_changed') {
            throw error
          }
        }
      }
      if (isCurrent()) {
        await withPegolottiDatabaseAuthority(
          () => {
            if (!isCurrent()) {
              throw new Error('Pegolotti profile changed during proposal completion')
            }
          },
          () => proposals.synchronized(completion)
        )
      }
    })
  }
}
