// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiSnapshot } from '../../../../shared/pegolotti'
import type { PegolottiSupplierWork } from '../../../../shared/pegolotti-supplier-collection-activity'
import { PegolottiTraining } from './PegolottiTraining'
import type * as supplierCollectionFeed from './world/supplier-collection-activity-feed'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const requestNavigation = vi.hoisted(() => vi.fn(() => true))
const collection = vi.hoisted(() => ({ work: [] as PegolottiSupplierWork[] }))
vi.mock('@/app-shell/pegolotti-navigation-intent', () => ({
  requestPegolottiNavigation: requestNavigation
}))
vi.mock('./world/supplier-collection-activity-feed', async (original) => ({
  ...(await original<typeof supplierCollectionFeed>()),
  subscribeToSupplierCollectionActivity: (
    _profileId: string,
    accept: (work: PegolottiSupplierWork[]) => void
  ) => {
    accept(collection.work)
    return () => {}
  }
}))

const originalProfile = useAppStore.getState().activeOrcaProfileId
const originalSwitching = useAppStore.getState().orcaProfileSwitching

function apiFor(snapshot: () => Promise<Pick<PegolottiSnapshot, 'suppliers' | 'invoices'>>) {
  return {
    supplierRecords: async () => ({
      ...(await snapshot()),
      view: 'training' as const,
      storeExample: null
    }),
    metroInvoiceBackfill: async () => null,
    onSupplierChange: () => () => {},
    basketDraft: async () => ({ revision: 'draft', needs: [], terms: [] })
  }
}

afterEach(() => {
  cleanup()
  useAppStore.setState({
    activeOrcaProfileId: originalProfile,
    orcaProfileSwitching: originalSwitching
  })
  requestNavigation.mockClear()
  collection.work = []
})

it('opens the exact invoice to review', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'test-profile', orcaProfileSwitching: false })
  render(
    <PegolottiTraining
      api={apiFor(async () => ({
        suppliers: [],
        prices: [],
        invoices: [
          {
            id: 'review',
            supplierId: 'halal-food-service',
            number: 'F-42',
            issuedOn: null,
            totalCents: 1200,
            currency: 'EUR',
            analysisStatus: 'partial'
          }
        ]
      }))}
      navigate={vi.fn()}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir la relecture de la facture' }))
  expect(requestNavigation).toHaveBeenCalledExactlyOnceWith({
    destination: 'invoices',
    supplierId: 'halal-food-service',
    invoiceFocus: { id: 'review', profileId: 'test-profile', mode: 'review' }
  })
})

it('ignores an older profile’s document when a reading finishes after the profile switch', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'old-profile', orcaProfileSwitching: false })
  let previous!: (snapshot: PegolottiSnapshot) => void
  const earlier = new Promise<PegolottiSnapshot>((resolve) => {
    previous = resolve
  })
  const api = apiFor(
    vi
      .fn()
      .mockReturnValueOnce(earlier)
      .mockResolvedValue({ suppliers: [], prices: [], invoices: [] })
  )
  const fallback = vi.fn()
  render(<PegolottiTraining api={api} navigate={fallback} />)
  act(() => useAppStore.setState({ activeOrcaProfileId: 'current-profile' }))
  await act(async () => {
    previous({
      suppliers: [],
      prices: [],
      invoices: [
        {
          id: 'earlier',
          supplierId: 'bullays',
          number: 'PREVIOUS-ONLY',
          issuedOn: null,
          totalCents: null,
          currency: 'EUR',
          analysisStatus: 'partial'
        }
      ]
    })
  })
  expect(screen.queryByText(/PREVIOUS-ONLY/u)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir les factures' }))
  expect(fallback).toHaveBeenCalledExactlyOnceWith('invoices')
  expect(requestNavigation).not.toHaveBeenCalled()
})

it('opens the native preparation at the saved revision', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'test-profile', orcaProfileSwitching: false })
  const revision = 'd'.repeat(64)
  const api = {
    ...apiFor(async () => ({ suppliers: [], prices: [], invoices: [] })),
    basketDraft: async () => ({
      revision,
      needs: [{ productId: 'store-rice', quantity: 1, maximumQuantity: 2 }],
      terms: []
    })
  }
  const fallback = vi.fn()
  render(<PegolottiTraining api={api} navigate={fallback} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Reprendre la préparation' }))
  expect(requestNavigation).toHaveBeenCalledExactlyOnceWith({
    destination: 'store',
    basketDraftChange: { kind: 'basket-draft-open', profileId: 'test-profile', revision }
  })
  expect(fallback).not.toHaveBeenCalled()
})

it('opens the store from the purchase lesson when there is no saved preparation', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'test-profile', orcaProfileSwitching: false })
  const fallback = vi.fn()
  render(
    <PegolottiTraining
      api={apiFor(async () => ({ suppliers: [], prices: [], invoices: [] }))}
      navigate={fallback}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Préparer depuis Mon magasin' }))
  expect(fallback).toHaveBeenCalledExactlyOnceWith('store')
  expect(requestNavigation).not.toHaveBeenCalled()
})

it('takes the blocked collection and its partial invoice to the corresponding native actions', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'test-profile', orcaProfileSwitching: false })
  collection.work = [
    {
      key: 'metro-documents',
      supplierId: 'metro',
      supplierName: 'METRO',
      kind: 'invoices',
      phase: 'paused'
    }
  ]
  const supplier = {
    description: '',
    lastSyncedAt: null,
    nextRunAt: null,
    monitoring: false,
    status: 'idle',
    error: null,
    connector: {
      version: 2,
      session: 'portal',
      catalogue: 'portal',
      photos: 'unavailable',
      promotions: 'unavailable',
      orders: 'invoice',
      invoices: 'portal',
      ordering: { entry: 'unavailable', variants: false, checkout: 'unavailable', orderMinimums: 0 }
    }
  } as const
  render(
    <PegolottiTraining
      api={apiFor(async () => ({
        suppliers: [
          {
            ...supplier,
            id: 'bullays',
            name: 'Bullay’s',
            connectorArchived: true,
            connectionStatus: 'needs_login'
          },
          {
            ...supplier,
            id: 'halal-food-service',
            name: 'Halal Food Service',
            connectionStatus: 'failed'
          },
          { ...supplier, id: 'metro', name: 'METRO', connectionStatus: 'failed' }
        ],
        prices: [],
        invoices: [
          {
            id: 'other-invoice',
            supplierId: 'halal-food-service',
            number: 'HFS-42',
            issuedOn: null,
            totalCents: null,
            currency: 'EUR',
            analysisStatus: 'partial'
          },
          {
            id: 'metro-invoice',
            supplierId: 'metro',
            number: 'METRO-42',
            issuedOn: null,
            totalCents: null,
            currency: 'EUR',
            analysisStatus: 'partial'
          }
        ]
      }))}
      navigate={vi.fn()}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir la connexion de METRO' }))
  expect(requestNavigation).toHaveBeenNthCalledWith(1, {
    destination: 'suppliers',
    supplierId: 'metro',
    connectionFocus: { profileId: 'test-profile' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la relecture de la facture' }))
  expect(requestNavigation).toHaveBeenNthCalledWith(2, {
    destination: 'invoices',
    supplierId: 'metro',
    invoiceFocus: { profileId: 'test-profile', id: 'metro-invoice', mode: 'review' }
  })
})
