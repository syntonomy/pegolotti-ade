// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PEGOLOTTI_NAVIGATION_REQUEST } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import type { PegolottiSupplier } from '../../../../shared/pegolotti'
import type { PegolottiSupplierWorkDetail } from '../../../../shared/pegolotti-supplier-collection-activity'
import { PegolottiSupplierWorkSection } from './PegolottiSupplierWorkSection'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState({ activeOrcaProfileId: null })
})

it('keeps settled imports as expandable receipts and follows the diagnostic for the exact catalogue run', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'restaurant' })
  const supplier: PegolottiSupplier = {
    id: 'metro',
    name: 'METRO',
    description: '',
    lastSyncedAt: null,
    nextRunAt: null,
    monitoring: false,
    status: 'done',
    connectionStatus: 'connected',
    error: null
  }
  const detail: PegolottiSupplierWorkDetail = {
    supplierId: 'metro',
    work: [],
    schedules: [],
    promotionCheck: null,
    catalogue: {
      status: 'running',
      runId: 'metro-catalogue-scan',
      updatedAt: '2026-11-21T06:00:00Z',
      count: 19,
      batches: 1,
      inspectedCount: 19,
      expectedCount: 40,
      progressUnit: 'variants',
      importedCount: 19,
      error: null
    }
  }
  let catalogue = detail.catalogue
  let supplierChanged: () => void = () => {}
  vi.stubGlobal('api', {
    pegolotti: {
      supplierInvoiceAnalysisProgress: async () => ({
        supplierId: 'metro',
        stored: 332,
        complete: 217,
        partial: 115,
        unavailable: 0,
        pending: 0,
        reconstructedOrders: 332
      }),
      supplierWorkDetail: async () => ({
        profileId: 'restaurant',
        activity: { ...detail, catalogue }
      }),
      onSupplierChange: (notify: (id: string) => void) => {
        supplierChanged = () => notify('metro')
        return () => {}
      },
      logs: async () => ({
        items: [
          { id: 'another-run', runId: 'another-run' },
          { id: 'removed-product', runId: 'metro-catalogue-scan', code: 'product-unavailable' },
          { id: 'metro-log', runId: 'metro-catalogue-scan' }
        ]
      })
    }
  })
  render(
    <PegolottiSupplierWorkSection
      supplierId="metro"
      supplier={supplier}
      invoiceCount={332}
      priceCount={0}
      orderCount={0}
      detailedOrderCount={0}
    />
  )

  await screen.findByRole('progressbar', { name: 'Progression · Catalogue' })
  const analysis = await screen.findByRole('button', {
    name: /Analyse des factures.*217 complètes.*115 partielles/
  })
  fireEvent.click(analysis)
  expect(screen.getByText('Commandes reconstituées', { selector: 'dt' })).toBeTruthy()
  catalogue = {
    ...catalogue,
    status: 'partial',
    partialReason: 'portal-limit',
    inspectedCount: 35,
    importedCount: 34,
    count: 44,
    missingCount: 1
  }
  await act(async () => supplierChanged())
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(screen.queryByText(/pagination/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^Catalogue/ }))
  expect(screen.getByText(/pagination/)).toBeTruthy()
  expect(screen.getByText('5', { selector: 'dd' })).toBeTruthy()
  const diagnostic = await screen.findByRole('button', { name: 'Voir le diagnostic' })
  const navigated = vi.fn()
  window.addEventListener(PEGOLOTTI_NAVIGATION_REQUEST, navigated, { once: true })
  fireEvent.click(diagnostic)
  expect(navigated.mock.calls[0]?.[0].detail).toEqual({
    destination: 'logs',
    logFocus: { profileId: 'restaurant', id: 'metro-log' }
  })
})
