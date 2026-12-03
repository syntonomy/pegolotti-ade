// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiBasketCartReview } from '../../../../../shared/pegolotti-basket-carts'
import type {
  PegolottiBasketReceiptCard,
  PegolottiBasketReceiptView
} from '../../../../../shared/pegolotti-basket-receipt'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiBasketCard } from './NativeChatPegolottiBasketCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const receipt = {
  kind: 'basket-receipt',
  profileId: 'restaurant',
  receiptId: 'd884e0fc-009e-4df9-b709-deeb083f774b',
  calculatedAt: '2026-11-22T20:13:00.000Z'
} satisfies PegolottiBasketReceiptCard
const planId = 'abd7ea6b-7094-46f2-8427-68db874e6507'
const confirmationId = '3011ff89-8424-45d5-91d6-8c27742f6b44'
const owner = {
  target: { kind: 'local' },
  sessionId: 'purchasing-chat',
  worktreeId: 'folder:achats'
} as const
const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
const result = {
  status: 'optimal',
  lines: [],
  suppliers: [],
  payableCents: 9_800,
  deferredCreditCents: 0
} as const
const receiptView: PegolottiBasketReceiptView = {
  status: 'matched',
  receipt: {
    receiptId: receipt.receiptId,
    calculatedAt: receipt.calculatedAt,
    draftRevision: 'draft-revision',
    commercialRevision: 'conditions-revision',
    result: { ...result, lines: [], suppliers: [] }
  },
  draftRevision: 'draft-revision',
  draft: { needs: [], terms: [] },
  cartResume: {
    result: { ...result, lines: [], suppliers: [], cartPlanId: planId },
    application: null
  }
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ activeOrcaProfileId, orcaProfileSwitching })
})

type BasketActions = Parameters<typeof NativeChatPegolottiBasketCard>[0]['api']
function renderCard(api: BasketActions, profileId = receipt.profileId): void {
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  render(
    <NativeChatVisualOwnerContext.Provider value={owner}>
      <NativeChatPegolottiBasketCard result={receipt} api={api} />
    </NativeChatVisualOwnerContext.Provider>
  )
}

it('uses the chat receipt and the reviewed baskets only after a user checks each supplier', async () => {
  const suppliers = [
    { supplierId: 'bullays', supplierName: 'Bullay’s', name: 'Riz', quantity: 2 },
    { supplierId: 'metro', supplierName: 'METRO', name: 'Penne', quantity: 1 },
    {
      supplierId: 'halal-food-service',
      supplierName: 'Halal Food Service',
      name: 'Eau',
      quantity: 3
    }
  ] as const
  const review: PegolottiBasketCartReview = {
    confirmation: { id: confirmationId, expiresAt: 4_102_444_800_000 },
    suppliers: suppliers.map(({ supplierId, supplierName, name, quantity }) => ({
      supplierId,
      supplierName,
      targets: [{ name, supplierProductId: name, currentPacks: 0, plannedPacks: quantity }],
      existing: {
        supplierId,
        lines: [{ id: 'already-there', productId: 'flour', name: 'Farine', quantity: 4 }]
      }
    }))
  }
  const basketReceipt = vi.fn<BasketActions['basketReceipt']>().mockResolvedValue(receiptView)
  const previewBasketCarts = vi.fn<BasketActions['previewBasketCarts']>().mockResolvedValue(review)
  const applyBasketCarts = vi.fn<BasketActions['applyBasketCarts']>().mockResolvedValue({
    status: 'completed',
    confirmed: suppliers.map(({ supplierId, name, quantity }) => ({
      supplierId,
      supplierProductId: name,
      packs: quantity
    }))
  })
  renderCard({ basketReceipt, previewBasketCarts, applyBasketCarts })

  expect(basketReceipt).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier les paniers' }))
  const confirm = await screen.findByRole('button', { name: 'Confirmer le remplissage' })
  expect(basketReceipt).toHaveBeenCalledExactlyOnceWith({
    profileId: receipt.profileId,
    receiptId: receipt.receiptId
  })
  expect(previewBasketCarts).toHaveBeenCalledExactlyOnceWith({
    profileId: receipt.profileId,
    planId
  })
  expect(confirm).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié le panier Bullay’s' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié le panier METRO' }))
  expect(confirm).toHaveProperty('disabled', true)
  expect(applyBasketCarts).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'J’ai vérifié le panier Halal Food Service' })
  )
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(applyBasketCarts).toHaveBeenCalledExactlyOnceWith({
      profileId: receipt.profileId,
      planId,
      confirmationId
    })
  )
})

it('discards the chat receipt lookup if the local profile changes before it completes', async () => {
  const pending = Promise.withResolvers<PegolottiBasketReceiptView>()
  const previewBasketCarts = vi.fn<BasketActions['previewBasketCarts']>()
  const applyBasketCarts = vi.fn<BasketActions['applyBasketCarts']>()
  renderCard({
    basketReceipt: vi.fn<BasketActions['basketReceipt']>().mockReturnValue(pending.promise),
    previewBasketCarts,
    applyBasketCarts
  })
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier les paniers' }))
  await act(async () => {
    useAppStore.setState({ activeOrcaProfileId: 'another-restaurant' })
    pending.resolve(receiptView)
  })
  expect(previewBasketCarts).not.toHaveBeenCalled()
  expect(applyBasketCarts).not.toHaveBeenCalled()
})
