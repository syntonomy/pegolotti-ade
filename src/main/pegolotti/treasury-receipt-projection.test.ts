import { expect, it, vi } from 'vitest'
import type { PegolottiBasketReceipt } from '../../shared/pegolotti-basket-receipt'
import { readPegolottiTreasuryReceiptProjection } from './treasury-receipt-projection'

const target = { profileId: 'restaurant-a', receiptId: '89a36a14-0b77-4d35-a90c-22f669c3aecf' }
const receipt: PegolottiBasketReceipt = {
  receiptId: target.receiptId,
  calculatedAt: '2026-11-22T08:00:00Z',
  draftRevision: 'draft-v4',
  commercialRevision: 'terms-v3',
  result: {
    status: 'best-found',
    payableCents: 1500,
    deferredCreditCents: 0,
    lines: [],
    suppliers: [
      {
        supplierId: 'metro',
        subtotalCents: 1500,
        deliveryCents: 0,
        discountCents: 0,
        payableCents: 1500,
        deferredCreditCents: 0
      }
    ],
    treasuryProjection: {
      status: 'checked',
      budget: {
        origin: 'declared',
        currency: 'EUR',
        revision: 11,
        updatedAt: null,
        settings: { availableAmount: 18.005, reserveAmount: 1, taxBasis: 'TTC' }
      },
      directCashTtcEur: 16.5,
      remainingTtcEur: 1.505,
      cashFlowsHt: [
        {
          supplierId: 'bullays',
          kind: 'deferred_credit',
          date: null,
          amountEur: 5,
          certain: false,
          includedInEconomic: false
        }
      ]
    }
  }
}

function sources() {
  return {
    findReceipt: vi.fn((id: string) => (id === receipt.receiptId ? receipt : null)),
    readDraftRevision: vi.fn(() => 'draft-v4'),
    readCommercialRevision: vi.fn(async () => 'terms-v3')
  }
}

const screen = { source: 'screen', profileId: target.profileId, isCurrent: () => true } as const

it('preserves the exact budget and dated state of the requested receipt', async () => {
  const reader = sources()
  await expect(
    readPegolottiTreasuryReceiptProjection(target, screen, reader)
  ).resolves.toMatchObject({
    status: 'current',
    calculatedAt: '2026-11-22T08:00:00Z',
    projection: {
      directCashTtcEur: 16.5,
      remainingTtcEur: 1.505,
      cashFlowsHt: [
        { supplierId: 'bullays', date: null, certain: false, includedInEconomic: false }
      ]
    }
  })
  reader.readCommercialRevision.mockResolvedValueOnce('terms-v4')
  await expect(
    readPegolottiTreasuryReceiptProjection(target, screen, reader)
  ).resolves.toMatchObject({
    status: 'historical',
    projection: { remainingTtcEur: 1.505 }
  })
})

it('refuses an unrelated profile before reading and rejects an unexpected returned receipt', async () => {
  const reader = sources()
  await expect(
    readPegolottiTreasuryReceiptProjection(target, { ...screen, profileId: 'restaurant-b' }, reader)
  ).rejects.toThrow()
  expect(reader.findReceipt).not.toHaveBeenCalled()
  reader.findReceipt.mockReturnValueOnce({ ...receipt, receiptId: 'other-id' })
  await expect(readPegolottiTreasuryReceiptProjection(target, screen, reader)).resolves.toEqual({
    status: 'unavailable'
  })
})

it('requires grants for all recorded suppliers, including a credit named only in a cash flow', async () => {
  const authority = {
    source: 'assistant',
    profileId: target.profileId,
    isCurrent: () => true,
    canReadSupplier: (id: string) => id === 'metro'
  } as const
  await expect(
    readPegolottiTreasuryReceiptProjection(target, authority, sources())
  ).resolves.toEqual({ status: 'unavailable' })
})

it('checks authorization again when a receipt read finishes after a waiting commercial lookup', async () => {
  const pending = Promise.withResolvers<string>()
  const reader = sources()
  reader.readCommercialRevision.mockReturnValue(pending.promise)
  let granted = true
  const authority = {
    source: 'assistant',
    profileId: target.profileId,
    isCurrent: () => true,
    canReadSupplier: () => granted
  } as const
  const reading = readPegolottiTreasuryReceiptProjection(target, authority, reader)
  granted = false
  pending.resolve('terms-v3')
  await expect(reading).resolves.toEqual({ status: 'unavailable' })
})

it('refuses publication when the native session or its extension is no longer current', async () => {
  const pending = Promise.withResolvers<string>()
  const reader = sources()
  reader.readCommercialRevision.mockReturnValue(pending.promise)
  let current = true
  const reading = readPegolottiTreasuryReceiptProjection(
    target,
    { ...screen, isCurrent: () => current },
    reader
  )
  current = false
  pending.resolve('terms-v3')
  await expect(reading).rejects.toThrow()
})
