// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type {
  PegolottiCatalogueCartQuantity,
  PegolottiCataloguePage,
  PegolottiSupplierCart
} from '../../../../shared/pegolotti-catalogue'
import { PegolottiCatalogue } from './PegolottiCatalogue'
import { PegolottiPromotionNotice } from './PegolottiCataloguePromotions'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const { listAutomationsForTarget, runAutomationNowForTarget } = vi.hoisted(() => ({
  listAutomationsForTarget: vi.fn(),
  runAutomationNowForTarget: vi.fn()
}))
vi.mock('@/components/automations/hosts/automation-host-client', () => ({
  listAutomationsForTarget,
  runAutomationNowForTarget
}))

afterEach(cleanup)

it('loads the catalogue using the filters requested when opening it', async () => {
  const catalogueProducts = vi.fn().mockResolvedValue({
    state: { supplierId: 'metro', status: 'complete', count: 0, cartAvailable: false },
    products: [],
    total: 0,
    facets: { categories: ['Boissons'], brands: ['Orangina'] }
  })
  const api = {
    catalogueProducts,
    supplierDirectory: async () => [{ id: 'metro', name: 'METRO' }],
    onSupplierChange: () => () => {}
  } as unknown as NonNullable<Window['api']['pegolotti']>
  render(
    <PegolottiCatalogue
      api={api}
      initialSupplier="metro"
      initialFocus={{
        query: 'orange',
        filters: { category: 'Boissons', brand: 'Orangina', sort: 'price-asc' }
      }}
    />
  )
  expect(
    (
      await screen.findByRole<HTMLInputElement>('searchbox', {
        name: 'Rechercher un produit'
      })
    ).value
  ).toBe('orange')
  expect(catalogueProducts).toHaveBeenNthCalledWith(1, 'metro', {
    query: 'orange',
    offset: 0,
    limit: 30,
    productId: undefined,
    filters: { category: 'Boissons', brand: 'Orangina', sort: 'price-asc' }
  })
})

it('keeps absolute quantities synchronized between the listing, product detail and supplier cart', async () => {
  const page: PegolottiCataloguePage = {
    state: {
      supplierId: 'bullays',
      status: 'complete',
      count: 1,
      batches: 1,
      inspectedCount: 1,
      expectedCount: 1,
      error: null,
      updatedAt: null,
      importAvailable: true,
      cartAvailable: true,
      canChangeVariant: false
    },
    products: [
      {
        supplierId: 'bullays',
        id: 'pack-42',
        name: 'Boîte de test',
        observedAt: '2026-11-20T13:00:00.000Z',
        minQuantity: 2,
        quantityStep: 3
      }
    ],
    total: 1
  }
  const cartAt = (quantity: number): PegolottiSupplierCart => ({
    supplierId: 'bullays',
    proof: { scopeFingerprint: 'account', contentFingerprint: String(quantity) },
    lines: quantity ? [{ id: 'line-7', productId: 'pack-42', name: 'Boîte de test', quantity }] : []
  })
  const setCatalogueCartQuantity = vi.fn(
    async (_supplier: string, change: PegolottiCatalogueCartQuantity) => cartAt(change.quantity)
  )
  const api = {
    catalogueProducts: async () => page,
    supplierDirectory: async () => [{ id: 'bullays', name: 'Bullay’s' }],
    readSupplierCart: async () => cartAt(2),
    setCatalogueCartQuantity,
    onSupplierChange: () => () => {}
  } as unknown as NonNullable<Window['api']['pegolotti']>

  render(<PegolottiCatalogue api={api} />)
  const cart = within(await screen.findByRole('complementary', { name: 'Panier · Bullay’s' }))
  const products = within(screen.getByRole('main'))
  const quantityLabel = { name: 'Quantité pour Boîte de test' }
  const listingQuantity = (await products.findAllByRole('spinbutton', quantityLabel))[0]
  expect((listingQuantity as HTMLInputElement).value).toBe('2')
  expect((cart.getByRole('spinbutton', quantityLabel) as HTMLInputElement).value).toBe('2')

  fireEvent.change(listingQuantity, { target: { value: '3' } })
  fireEvent.blur(listingQuantity)
  expect(setCatalogueCartQuantity).not.toHaveBeenCalled()
  fireEvent.change(listingQuantity, { target: { value: '5' } })
  fireEvent.blur(listingQuantity)
  await waitFor(() => {
    expect(setCatalogueCartQuantity).toHaveBeenCalledExactlyOnceWith('bullays', {
      scopeFingerprint: 'account',
      productId: 'pack-42',
      quantity: 5
    })
    expect((cart.getByRole('spinbutton', quantityLabel) as HTMLInputElement).value).toBe('5')
  })

  fireEvent.click(screen.getByRole('button', { name: 'Boîte de test' }))
  const details = await screen.findByRole('dialog', { name: 'Boîte de test' })
  expect((within(details).getByRole('spinbutton', quantityLabel) as HTMLInputElement).value).toBe(
    '5'
  )
  const modalQuantity = within(details).getByRole('spinbutton', quantityLabel)
  fireEvent.change(modalQuantity, { target: { value: '0' } })
  fireEvent.blur(modalQuantity)
  await within(details).findByRole('button', { name: 'Ajouter au panier Boîte de test' })
  expect(setCatalogueCartQuantity).toHaveBeenLastCalledWith('bullays', {
    scopeFingerprint: 'account',
    productId: 'pack-42',
    quantity: 0
  })
  expect(cart.queryByRole('spinbutton', quantityLabel)).toBeNull()
})

it('waits for a registered supplier before reading a catalogue', async () => {
  const catalogueProducts = vi.fn()
  const api = {
    catalogueProducts,
    supplierDirectory: async () => [],
    onSupplierChange: () => () => {}
  } as unknown as NonNullable<Window['api']['pegolotti']>
  render(<PegolottiCatalogue api={api} />)
  await screen.findByText('Ajoute un fournisseur pour consulter son catalogue.')
  expect(catalogueProducts).not.toHaveBeenCalled()
})

it('opens the recorded promotions occurrence from the catalogue without starting a new run', async () => {
  const state = useAppStore.getState()
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant-test',
    orcaProfileSwitching: false,
    pendingAutomationRunNavigation: null,
    openAutomationsPage: vi.fn()
  })
  try {
    listAutomationsForTarget.mockResolvedValue([
      {
        id: 'bullays-collection',
        executionTargetType: 'local',
        action: { kind: 'supplier-collection', supplierId: 'bullays' }
      },
      {
        id: 'metro-promotions',
        executionTargetType: 'local',
        action: { kind: 'supplier-collection', supplierId: 'metro', scope: 'promotions' }
      },
      {
        id: 'bullays-promotions',
        executionTargetType: 'local',
        action: { kind: 'supplier-collection', supplierId: 'bullays', scope: 'promotions' }
      }
    ])
    render(
      <PegolottiPromotionNotice
        supplierId="bullays"
        check={{
          runId: 'recorded-run-31',
          status: 'done',
          checkedAt: '2026-11-20T13:00:00.000Z',
          lastSuccessAt: '2026-11-20T13:00:00.000Z',
          coverage: 'listed',
          count: 0
        }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Voir le dernier relevé' }))
    await waitFor(() =>
      expect(useAppStore.getState().pendingAutomationRunNavigation).toMatchObject({
        automationId: 'bullays-promotions',
        runId: 'recorded-run-31'
      })
    )
    expect(runAutomationNowForTarget).not.toHaveBeenCalled()
  } finally {
    useAppStore.setState(state, true)
    listAutomationsForTarget.mockReset()
    runAutomationNowForTarget.mockReset()
  }
})
