import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemRecord } from './bot-items-schema'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { ProductProposalContext } from './pegolotti-product-proposals'
import { completePegolottiProductProposals } from './pegolotti-product-proposal-completions'

export const automaticProductMatchNote =
  'Les rapprochements documentés ont été appliqués automatiquement dans Mon magasin.'

export const reviewQuestion =
  'Les cas encore ambigus restent à vérifier dans Mon magasin ; les rapprochements documentés sont appliqués automatiquement.'

export async function completePublishedProductProposals(
  {
    items,
    service,
    canRead,
    changed
  }: Pick<ProductProposalContext, 'items' | 'service' | 'canRead' | 'changed'>,
  productId: string,
  suppliers: readonly PegolottiLiveSupplierId[]
): Promise<void> {
  const ownerStatus = items.ownerStatus
  if (!ownerStatus) {
    return
  }
  await completePegolottiProductProposals(
    {
      proposals: service.restaurantStore.productProposals,
      items: () => ({
        get: (...args) => items.get(...args),
        ownerStatus: (...args) => ownerStatus(...args)
      }),
      isCurrent: () => suppliers.every((id) => canRead(id)),
      changed: () => changed()
    },
    productId
  )
}

export async function isAutomaticallyCompletedProductProposal(
  items: Pick<BotItemsRemote, 'events'>,
  item: BotItemRecord | null,
  botId: string
): Promise<boolean> {
  if (!item || item.status !== 'done' || item.closeNote !== automaticProductMatchNote) {
    return false
  }
  const [event] = await items.events(item.uid, item.lastEventId - 1, 1)
  return (
    event?.id === item.lastEventId &&
    event.kind === 'status' &&
    event.actor.kind === 'bot' &&
    event.actor.botId === botId &&
    event.data.to === 'done'
  )
}

export async function confirmsPublication(
  items: Pick<BotItemsRemote, 'events'>,
  item: BotItemRecord,
  baseEvent: number | null,
  botId: string,
  chatId: string
): Promise<boolean> {
  if (baseEvent === null || item.questionEvent === null || item.questionEvent <= baseEvent) {
    return false
  }
  const [question, status] = await items.events(item.uid, item.questionEvent - 1, 2)
  const authoredByRole = [question, status].every(
    (event) =>
      event?.actor.kind === 'bot' && event.actor.botId === botId && event.actor.chatId === chatId
  )
  return (
    authoredByRole &&
    question?.id === item.questionEvent &&
    question.kind === 'commented' &&
    question.data.text === reviewQuestion &&
    status?.id === item.lastEventId &&
    status.kind === 'status' &&
    status.data.to === 'needs_you'
  )
}
