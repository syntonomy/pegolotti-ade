// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type {
  PegolottiBasketCartApplication,
  PegolottiBasketCartReview
} from '../../../../shared/pegolotti-basket-carts'
import { PegolottiBasketCartFill } from './PegolottiBasketCartFill'
import type { PegolottiPreparedCheckoutApi } from './PegolottiPreparedCheckoutActions'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

it('requires each supplier to be checked again when the carts are reread', async () => {
  const scope = { profileId: 'restaurant', planId: '0d9581d2-1db0-497b-bcf4-be252135a096' }
  const confirmation = {
    id: '96afabd7-ac05-4e4d-9e5b-ae95185d8512',
    expiresAt: 4_102_444_800_000
  }
  const row = {
    supplierId: 'metro' as const,
    supplierName: 'METRO',
    targets: [{ name: 'Farine', supplierProductId: 'farine', currentPacks: 1, plannedPacks: 2 }]
  }
  const confirmedReview: PegolottiBasketCartReview = {
    suppliers: [
      {
        ...row,
        establishment: 'Halle 001',
        existing: {
          supplierId: 'metro',
          lines: [{ id: 'line-1', productId: 'farine', name: 'Farine', quantity: 1 }]
        }
      },
      {
        supplierId: 'bullays',
        supplierName: 'Bullay’s',
        targets: [{ name: 'Riz', supplierProductId: 'riz', currentPacks: 0, plannedPacks: 3 }],
        existing: { supplierId: 'bullays', lines: [] }
      }
    ],
    confirmation
  }
  const preview = vi
    .fn<() => Promise<PegolottiBasketCartReview>>()
    .mockResolvedValueOnce({
      suppliers: [{ ...row, existing: null, issue: 'Portail indisponible' }]
    })
    .mockResolvedValueOnce({
      ...confirmedReview,
      confirmation: { ...confirmation, id: '89ba9335-b655-4483-96ff-0cdde32ca750' }
    })
    .mockResolvedValue(confirmedReview)
  const apply = vi.fn(async (): Promise<PegolottiBasketCartApplication> => ({
    status: 'blocked',
    confirmed: [],
    issue: 'Le panier a changé'
  }))
  render(
    <PegolottiBasketCartFill
      profileId={scope.profileId}
      result={{
        status: 'optimal',
        lines: [],
        suppliers: [],
        payableCents: 1800,
        deferredCreditCents: 0,
        cartPlanId: scope.planId
      }}
      disabled={false}
      expired={false}
      initialApplication={null}
      preview={preview}
      apply={apply}
      onBusyChange={() => {}}
    >
      <span>Préparation</span>
    </PegolottiBasketCartFill>
  )

  fireEvent.click(screen.getByRole('button', { name: 'Vérifier les paniers' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(preview).toHaveBeenCalledWith(scope)
  expect(apply).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Confirmer le remplissage' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Relire les paniers' }))
  const confirm = await screen.findByRole('button', { name: 'Confirmer le remplissage' })
  expect(screen.getByText('1 → 2 colis')).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié le panier METRO' }))
  expect(confirm).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié le panier Bullay’s' }))
  expect(confirm).toHaveProperty('disabled', false)
  fireEvent.click(screen.getByRole('button', { name: 'Relire les paniers' }))
  const rereadConfirm = await screen.findByRole('button', { name: 'Confirmer le remplissage' })
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié le panier METRO' }))
  expect(rereadConfirm).toHaveProperty('disabled', true)
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié le panier Bullay’s' }))
  fireEvent.click(rereadConfirm)
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith({ ...scope, confirmationId: confirmation.id })
  )
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Confirmer le remplissage' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Vérifier les paniers' })).toBeTruthy()
})

it('opens checkout with the current proof for a completely verified supplier', async () => {
  const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
  useAppStore.setState({ activeOrcaProfileId: 'restaurant', orcaProfileSwitching: false })
  const proof = { scopeFingerprint: 'borne-locale', contentFingerprint: 'lecture-actuelle' }
  const checkoutApi = {
    supplierDirectory: vi
      .fn<NonNullable<PegolottiPreparedCheckoutApi['supplierDirectory']>>()
      .mockResolvedValue([
        { id: 'metro', name: 'METRO', checkout: true },
        { id: 'bullays', name: 'Bullay’s', checkout: true }
      ]),
    readSupplierCart: vi
      .fn<NonNullable<PegolottiPreparedCheckoutApi['readSupplierCart']>>()
      .mockResolvedValue({
        supplierId: 'metro',
        lines: [{ id: 'line-1', productId: 'farine', name: 'Farine', quantity: 3 }],
        proof
      }),
    openSupplierCheckout: vi
      .fn<NonNullable<PegolottiPreparedCheckoutApi['openSupplierCheckout']>>()
      .mockResolvedValue('checkout')
  }
  const line = {
    productId: 'need-1',
    productName: 'Farine',
    supplierId: 'metro' as const,
    supplierProductId: 'farine',
    offerName: 'Farine',
    packs: 1,
    quantity: 1,
    unit: 'kg' as const,
    subtotalCents: 600
  }
  try {
    render(
      <PegolottiBasketCartFill
        profileId="restaurant"
        result={{
          status: 'optimal',
          lines: [
            line,
            { ...line, productId: 'need-2', packs: 2 },
            { ...line, supplierId: 'bullays', supplierProductId: 'rice' }
          ],
          suppliers: ['metro', 'bullays'].map((supplierId) => ({
            supplierId: supplierId as 'metro' | 'bullays',
            subtotalCents: null,
            deliveryCents: null,
            discountCents: null,
            payableCents: 600,
            deferredCreditCents: 0
          })),
          payableCents: 1200,
          deferredCreditCents: 0
        }}
        disabled={false}
        expired={false}
        initialApplication={{
          status: 'partial',
          confirmed: [{ supplierId: 'metro', supplierProductId: 'farine', packs: 3 }]
        }}
        preview={vi.fn()}
        apply={vi.fn()}
        checkoutApi={checkoutApi}
      />
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Continuer la commande chez METRO' }))
    await waitFor(() =>
      expect(checkoutApi.openSupplierCheckout).toHaveBeenCalledExactlyOnceWith({
        profileId: 'restaurant',
        supplierId: 'metro',
        proof
      })
    )
    expect(screen.queryByRole('button', { name: 'Continuer la commande chez Bullay’s' })).toBeNull()
  } finally {
    useAppStore.setState({ activeOrcaProfileId, orcaProfileSwitching })
  }
})

it('confirms every ready cart in one gesture and lists a cart-less supplier to order separately', async () => {
  const planId = '0d9581d2-1db0-497b-bcf4-be252135a096'
  const confirmation = { id: '96afabd7-ac05-4e4d-9e5b-ae95185d8512', expiresAt: 4_102_444_800_000 }
  const ready = (supplierId: string, supplierName: string) => ({
    supplierId,
    supplierName,
    targets: [{ name: 'Farine', supplierProductId: 'farine', currentPacks: 0, plannedPacks: 2 }],
    existing: { supplierId, lines: [] }
  })
  const line = {
    productId: 'need-1',
    productName: 'Fraisier',
    supplierId: 'khadispal',
    supplierProductId: 'fraisier',
    offerName: 'Fraisier 8 parts',
    supplierReference: 'KH-22',
    packs: 3,
    quantity: 3,
    unit: 'piece' as const,
    subtotalCents: 4200
  }
  render(
    <PegolottiBasketCartFill
      profileId="restaurant"
      result={{
        status: 'optimal',
        lines: [line],
        suppliers: [],
        payableCents: 4200,
        deferredCreditCents: 0,
        cartPlanId: planId,
        cartUnavailableSuppliers: ['khadispal']
      }}
      disabled={false}
      expired={false}
      initialApplication={null}
      preview={vi.fn(async () => ({
        suppliers: [ready('metro', 'METRO'), ready('bullays', 'Bullay’s')],
        confirmation
      }))}
      apply={vi.fn()}
    />
  )

  const orderList = screen.getByRole('region', { name: 'À commander à part' })
  expect(orderList.textContent).toContain('Fraisier 8 parts')
  expect(orderList.textContent).toContain('KH-22')
  expect(orderList.textContent).toContain('3 colis')
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier les paniers' }))
  const confirm = await screen.findByRole('button', { name: 'Confirmer le remplissage' })
  expect(confirm).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'J’ai vérifié les 2 paniers prêts' }))
  expect(confirm).toHaveProperty('disabled', false)
})
