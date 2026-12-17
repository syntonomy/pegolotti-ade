// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiConnectionStatus } from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueCartQuantity,
  PegolottiCataloguePage,
  PegolottiSupplierCart
} from '../../../../shared/pegolotti-catalogue'
import { PegolottiCatalogue } from './PegolottiCatalogue'
import type { PegolottiCatalogueViewApi } from './pegolotti-catalogue-view-api'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()
const previousState = useAppStore.getState()
beforeEach(() =>
  useAppStore.setState({ activeOrcaProfileId: 'restaurant-test', orcaProfileSwitching: false })
)
afterEach(() => {
  cleanup()
  localStorage.clear()
  useAppStore.setState(previousState, true)
})

const quantityLabel = { name: 'Quantité pour Boîte de test' }
const cartLabel = { name: 'Panier · Bullay’s' }
const cartAt = (quantity: number): PegolottiSupplierCart => ({
  supplierId: 'bullays',
  proof: { scopeFingerprint: 'account', contentFingerprint: String(quantity) },
  lines: quantity ? [{ id: 'line-7', productId: 'pack-42', name: 'Boîte de test', quantity }] : []
})

function catalogueWithConnection(initialStatus: PegolottiConnectionStatus) {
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
      importAvailable: false,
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
  let connectionStatus = initialStatus
  let quantity = 2
  let readCart = async () => cartAt(quantity)
  const listeners = new Set<(id: string) => void>()
  const unused = async (): Promise<never> => {
    throw new Error('Endpoint outside this catalogue scenario')
  }
  const api: PegolottiCatalogueViewApi = {
    catalogueProducts: async () => page,
    supplierDirectory: async () => [{ id: 'bullays', name: 'Bullay’s' }],
    supplierAutomation: async () => ({
      supplier: {
        id: 'bullays',
        name: 'Bullay’s',
        description: '',
        connectionStatus,
        lastSyncedAt: null,
        nextRunAt: null,
        monitoring: false,
        status: 'idle',
        error: null
      },
      runs: []
    }),
    connect: unused,
    openSupplierCheckout: unused,
    openSupplierOrderPortal: unused,
    importCatalogue: unused,
    prepareSuppliersAssistant: unused,
    catalogueProductImage: async () => null,
    cataloguePromotionPeriods: async () => [],
    catalogueStockHistory: async () => [],
    checkCatalogueLiveOffer: unused,
    readSupplierCart: async () => {
      if (connectionStatus !== 'connected') {
        throw new Error('Supplier is not connected')
      }
      return readCart()
    },
    setCatalogueCartQuantity: async (_supplier: string, change: PegolottiCatalogueCartQuantity) => {
      quantity = change.quantity
      return cartAt(quantity)
    },
    onSupplierChange: (listener: (id: string) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  return {
    api,
    setConnection: (status: PegolottiConnectionStatus) => {
      connectionStatus = status
    },
    setCartReader: (read: () => Promise<PegolottiSupplierCart>) => {
      readCart = read
    },
    notify: () => {
      for (const listener of listeners) {
        listener('bullays')
      }
    }
  }
}

it('keeps absolute quantities synchronized between the listing, product detail and supplier cart', async () => {
  const fixture = catalogueWithConnection('connected')
  render(<PegolottiCatalogue api={fixture.api} />)
  const cart = within(await screen.findByRole('complementary', cartLabel))
  const products = within(screen.getByRole('main'))
  const listingQuantity = (
    await products.findAllByRole<HTMLInputElement>('spinbutton', quantityLabel)
  )[0]!
  expect(listingQuantity.value).toBe('2')
  expect(cart.getByRole<HTMLInputElement>('spinbutton', quantityLabel).value).toBe('2')
  fireEvent.change(listingQuantity, { target: { value: '3' } })
  fireEvent.blur(listingQuantity)
  expect(listingQuantity.value).toBe('2')
  fireEvent.change(listingQuantity, { target: { value: '5' } })
  fireEvent.blur(listingQuantity)
  await waitFor(() =>
    expect(cart.getByRole<HTMLInputElement>('spinbutton', quantityLabel).value).toBe('5')
  )
  fireEvent.click(screen.getByRole('button', { name: 'Boîte de test' }))
  const details = await screen.findByRole('dialog', { name: 'Boîte de test' })
  const modalQuantity = within(details).getByRole<HTMLInputElement>('spinbutton', quantityLabel)
  expect(modalQuantity.value).toBe('5')
  fireEvent.change(modalQuantity, { target: { value: '0' } })
  fireEvent.blur(modalQuantity)
  await within(details).findByRole('button', { name: 'Ajouter au panier Boîte de test' })
  expect(cart.queryByRole('spinbutton', quantityLabel)).toBeNull()
})

it('keeps recorded products readable offline, enables a connected cart and exposes its actual failure', async () => {
  const fixture = catalogueWithConnection('needs_login')
  render(<PegolottiCatalogue api={fixture.api} />)
  await screen.findByRole('button', { name: 'Boîte de test' })
  await screen.findByRole('button', { name: 'Voir le fournisseur' })
  expect(screen.queryByRole('complementary', cartLabel)).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => {
    fixture.setConnection('connected')
    fixture.notify()
  })
  const cart = within(await screen.findByRole('complementary', cartLabel))
  expect((await cart.findByRole<HTMLInputElement>('spinbutton', quantityLabel)).value).toBe('2')
  fixture.setCartReader(async () => {
    throw new Error('Supplier cart service unavailable')
  })
  await act(async () => fixture.notify())
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Boîte de test' })).toBeTruthy()
})

it('discards a cart reply from before a disconnect after a fresh connection is established', async () => {
  const fixture = catalogueWithConnection('connected')
  render(<PegolottiCatalogue api={fixture.api} />)
  await screen.findAllByRole('spinbutton', quantityLabel)
  const entered = Promise.withResolvers<void>()
  const stale = Promise.withResolvers<PegolottiSupplierCart>()
  fixture.setCartReader(() => {
    entered.resolve()
    return stale.promise
  })
  await act(async () => fixture.notify())
  await entered.promise
  await act(async () => {
    fixture.setConnection('needs_login')
    fixture.notify()
  })
  expect(screen.queryByRole('complementary', cartLabel)).toBeNull()
  fixture.setCartReader(async () => cartAt(8))
  await act(async () => {
    fixture.setConnection('connected')
    fixture.notify()
  })
  const cart = within(await screen.findByRole('complementary', cartLabel))
  expect((await cart.findByRole<HTMLInputElement>('spinbutton', quantityLabel)).value).toBe('8')
  await act(async () => {
    stale.resolve(cartAt(20))
  })
  expect(cart.getByRole<HTMLInputElement>('spinbutton', quantityLabel).value).toBe('8')
})
