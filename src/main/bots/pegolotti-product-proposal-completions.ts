import type { RestaurantProductProposals } from '../pegolotti/restaurant-product-proposals'
import { BotItemError } from './bot-item-error'
import type { BotItemsRemote } from './bot-items-ops'
import {
  pegolottiProductProposalUid,
  withPegolottiProductProposalItem
} from './pegolotti-product-proposals'

type CompletionInputs = {
  proposals: Pick<RestaurantProductProposals, 'pendingNativeItems' | 'completion' | 'synchronized'>
  items: () => Pick<BotItemsRemote, 'get' | 'ownerStatus'>
  isCurrent: () => boolean
  changed: (botId: string) => void
}

export async function completePegolottiProductProposals(
  { proposals, items, isCurrent, changed }: CompletionInputs,
  productId?: string
): Promise<void> {
  for (const uid of proposals.pendingNativeItems(productId)) {
    if (!isCurrent()) {
      return
    }
    await withPegolottiProductProposalItem(uid, async () => {
      if (!isCurrent()) {
        return
      }
      const completion = proposals.completion(uid)
      if (!completion) {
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
          await store.ownerStatus(
            {
              uids: [uid],
              to: 'done',
              reason:
                'Les références proposées pour cet article ont été traitées dans Mon magasin.',
              expectedVersion: completion.nativeVersion
            },
            { kind: 'owner' }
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
        proposals.synchronized(completion)
      }
    })
  }
}
