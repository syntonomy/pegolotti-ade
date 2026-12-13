import { createHash } from 'node:crypto'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'

const writing = new Map<string, Promise<void>>()

export function pegolottiProductProposalUid(botId: string, productId: string): string {
  return `pegolotti-product-${createHash('sha256')
    .update(JSON.stringify([botId, productId]))
    .digest('hex')}`
}

export function withPegolottiProductProposalItem<T>(uid: string, operation: () => Promise<T>) {
  return runKeyedSerializedOperation(writing, uid, operation)
}
