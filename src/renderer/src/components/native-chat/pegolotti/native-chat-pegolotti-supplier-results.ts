import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { pegolottiBasketDraftChangeKey } from '../../../../../shared/pegolotti-basket-draft-edit'

export const PEGOLOTTI_CHAT_LIST_LIMIT = 5

export function pegolottiSupplierCardKey(result: PegolottiSupplierChatResult): string {
  if (result.kind === 'assistant-view') {
    return JSON.stringify(result)
  }
  if (result.kind === 'connector-lifecycle' || result.kind === 'signed-install') {
    return JSON.stringify(result)
  }
  if (result.kind === 'recipe-file-picker') {
    return `${result.kind}:${result.profileId}`
  }
  if (result.kind === 'recipe-import') {
    return JSON.stringify([result.kind, result.profileId, result.importId, result.draft])
  }
  if (result.kind === 'recipe-detail') {
    const { recipeId, revision, manifestDigest } = result.target
    return JSON.stringify([
      result.kind,
      result.profileId,
      recipeId,
      revision,
      manifestDigest,
      result.editRevision,
      result.preparation
    ])
  }
  if (result.kind === 'basket-delegation' || result.kind === 'stock-delegation') {
    return `${result.profileId}:${result.kind}:${result.taskId}`
  }
  if (result.kind === 'basket-receipt') {
    return `${result.profileId}:${result.kind}:${result.receiptId}`
  }
  if (result.kind === 'basket-supplier-access') {
    return `${result.profileId}:${result.kind}:${result.proposalId}`
  }
  if (result.kind === 'catalogue-product') {
    return JSON.stringify([result.kind, result.profileId, result.supplierId, result.productId])
  }
  if (result.kind === 'store-product') {
    return JSON.stringify([result.kind, result.profileId, result.productId])
  }
  if (result.kind === 'basket-draft-change') {
    return pegolottiBasketDraftChangeKey(result)
  }
  if (result.kind === 'treasury-budget-proposal') {
    const { availableAmount, reserveAmount } = result.patch
    return JSON.stringify([
      result.kind,
      result.profileId,
      result.expectedView,
      { availableAmount, reserveAmount }
    ])
  }
  if (result.kind === 'commercial-contract-import') {
    return JSON.stringify([
      result.kind,
      result.profileId,
      result.supplierId,
      result.expectedRevision
    ])
  }
  if (result.kind === 'stock-item') {
    return JSON.stringify([result.kind, result.profileId, result.productId, result.revision])
  }
  if (result.kind === 'stock-correction-proposal') {
    return JSON.stringify([
      result.kind,
      result.profileId,
      result.productId,
      result.correctsEventId,
      result.expectedRevision,
      result.quantity,
      result.reason
    ])
  }
  if (result.kind === 'connector-request') {
    return `${result.profileId}:${result.kind}:${result.task.taskId}`
  }
  if (result.kind === 'cart-change') {
    return `${result.supplierId}:${result.kind}:${result.intentId}`
  }
  if (
    result.kind === 'invoice-delegation' ||
    result.kind === 'order-delegation' ||
    result.kind === 'catalogue-delegation'
  ) {
    return `${result.supplierId}:${result.kind}:${result.taskId}`
  }
  if (result.kind === 'invoice-review') {
    return JSON.stringify([result.kind, result.profileId, result.supplierId, result.invoiceId])
  }
  if (result.kind === 'invoice-chat-import') {
    return JSON.stringify([
      result.kind,
      result.profileId,
      result.workspaceId,
      result.sessionId,
      result.clientMessageId,
      result.expectedRevision,
      result.sourceHash
    ])
  }
  if (result.kind === 'invoice-relation-proposal') {
    return JSON.stringify([
      result.kind,
      result.profileId,
      result.supplierId,
      result.invoiceId,
      result.targetId,
      result.relationKind,
      result.action,
      result.sourceHash,
      result.targetHash,
      result.sourceRevision,
      result.targetRevision,
      result.expectedEvent,
      result.expectedRevision
    ])
  }
  if (result.kind === 'price-history') {
    return JSON.stringify([
      result.supplierId,
      result.kind,
      result.current.reference,
      result.current.revision
    ])
  }
  if (result.kind === 'document-price-history') {
    return JSON.stringify([
      result.supplierId,
      result.source,
      result.document.id,
      result.document.line
    ])
  }
  if (result.kind === 'promotion-run') {
    return JSON.stringify([result.kind, result.profileId, result.supplierId, result.runId])
  }
  if (result.kind === 'orders' && result.orders.length === 1) {
    return `${result.supplierId}:${result.kind}:${result.orders[0]?.id}`
  }
  if (result.kind === 'invoices' || result.kind === 'prices' || result.kind === 'orders') {
    return JSON.stringify([result.kind, result.supplierId, result.filters])
  }
  if (result.kind === 'restaurant-menu-import') {
    return JSON.stringify([result.kind, result.profileId, result.previewId])
  }
  if (result.kind === 'restaurant-menu-source') {
    return JSON.stringify([result.kind, result.profileId, result.url, result.reason])
  }
  return JSON.stringify([result.kind, result.supplierId])
}

export function pegolottiSupplierCardAnchor(
  turnKey: string | undefined,
  messageId: string
): string {
  return turnKey === undefined ? `message:${messageId}` : `turn:${turnKey}`
}

export function nativeChatPegolottiSupplierCards(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[]
): ReadonlyMap<string, readonly PegolottiSupplierChatResult[]> {
  const cards = new Map<string, Map<string, PegolottiSupplierChatResult>>()
  for (const [index, message] of messages.entries()) {
    for (const block of message.blocks) {
      const result =
        block.type === 'text'
          ? block.pegolottiEvent?.card
          : block.type === 'tool-result' && !block.isError && block.pegolottiSupplierResult
      if (!result || result.kind === 'assistant-view') {
        continue
      }
      const key = pegolottiSupplierCardAnchor(turnKeys[index], message.id)
      const turnCards = cards.get(key) ?? new Map()
      turnCards.set(pegolottiSupplierCardKey(result), result)
      cards.set(key, turnCards)
    }
  }
  return new Map(Array.from(cards, ([key, turn]) => [key, [...turn.values()]]))
}

export function estimatePegolottiSupplierCards(
  results: readonly PegolottiSupplierChatResult[]
): number {
  return results.reduce((height, result) => {
    if (result.kind === 'assistant-view') {
      return height
    }
    if (result.kind === 'invoice-review') {
      return height + 120 + ('lines' in result ? result.lines.length * 48 : 0)
    }
    if (result.kind === 'document-price-history') {
      return height + 275
    }
    if (result.kind === 'connection') {
      return height + 180
    }
    if (result.kind === 'invoice-queue') {
      return height + 230
    }
    if (result.kind === 'promotion-run') {
      return height + 180
    }
    if (
      result.kind === 'cart-change' ||
      result.kind === 'basket-receipt' ||
      result.kind === 'basket-supplier-access' ||
      result.kind === 'catalogue-product' ||
      result.kind === 'store-product' ||
      result.kind === 'recipe-detail' ||
      result.kind === 'recipe-import' ||
      result.kind === 'recipe-file-picker' ||
      result.kind === 'restaurant-menu-import' ||
      result.kind === 'restaurant-menu-source' ||
      result.kind === 'basket-draft-change' ||
      result.kind === 'treasury-budget-proposal' ||
      result.kind === 'commercial-contract-import' ||
      result.kind === 'basket-delegation' ||
      result.kind === 'stock-delegation' ||
      result.kind === 'invoice-delegation' ||
      result.kind === 'order-delegation' ||
      result.kind === 'catalogue-delegation' ||
      result.kind === 'invoice-chat-import' ||
      result.kind === 'invoice-relation-proposal' ||
      result.kind === 'stock-item' ||
      result.kind === 'stock-correction-proposal' ||
      result.kind === 'connector-request' ||
      result.kind === 'connector-lifecycle' ||
      result.kind === 'signed-install' ||
      result.kind === 'price-history'
    ) {
      return height + 140
    }
    if (result.kind === 'orders') {
      return height + 96 + Math.min(result.orders.length, PEGOLOTTI_CHAT_LIST_LIMIT) * 64
    }
    const count = result.kind === 'invoices' ? result.invoices.length : result.prices.length
    const rowHeight = result.kind === 'invoices' ? 60 : 100
    return height + 94 + Math.min(count, PEGOLOTTI_CHAT_LIST_LIMIT) * rowHeight
  }, 0)
}
