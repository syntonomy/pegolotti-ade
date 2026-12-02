import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import Database from '../sqlite/sync-database'
import {
  initializePegolottiBasketReceipts,
  PegolottiBasketReceiptStore
} from './basket-receipt-store'

it('restores an exact quote after reopening and refuses a different draft revision', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-basket-receipts-'))
  const path = join(root, 'preparation.sqlite')
  let db = new Database(path)
  const store = new PegolottiBasketReceiptStore((work) => work(db))
  try {
    initializePegolottiBasketReceipts(db)
    const result = {
      status: 'best-found',
      lines: [
        {
          productId: 'flour',
          productName: 'Farine',
          supplierId: 'metro',
          supplierProductId: 'flour-sack',
          storeOfferLinkId: 'approved-link-flour',
          offerName: 'Farine 5 kg',
          packs: 2,
          quantity: 10,
          unit: 'kg',
          subtotalCents: 2920
        }
      ],
      suppliers: [
        {
          supplierId: 'metro',
          subtotalCents: 2920,
          deliveryCents: 225,
          discountCents: 0,
          payableCents: 3145,
          deferredCreditCents: 0
        }
      ],
      payableCents: 3145,
      deferredCreditCents: 0,
      cartPlanId: 'write-access-for-a-different-surface'
    } satisfies PegolottiBasketResult
    const input = { draftRevision: 'draft-a', commercialRevision: 'conditions-a', result }
    const recorded = store.record(input)
    expect(recorded.result).not.toHaveProperty('cartPlanId')
    const duplicate = store.record(input)
    expect(duplicate.receiptId).toBe(recorded.receiptId)
    db.close()
    db = new Database(path)
    expect(store.read(recorded.receiptId, 'draft-a')).toMatchObject({
      status: 'matched',
      receipt: {
        draftRevision: 'draft-a',
        commercialRevision: 'conditions-a',
        result: {
          status: 'best-found',
          payableCents: 3145,
          lines: [{ packs: 2, quantity: 10, storeOfferLinkId: 'approved-link-flour' }]
        }
      }
    })
    expect(store.read(recorded.receiptId, 'draft-b')).toEqual({ status: 'draft-changed' })
    expect(store.read('another-profile-receipt', 'draft-a')).toEqual({ status: 'unavailable' })
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
