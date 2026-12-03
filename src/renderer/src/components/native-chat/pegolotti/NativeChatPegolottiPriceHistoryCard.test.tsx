// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PEGOLOTTI_NAVIGATION_REQUEST } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import { NativeChatPegolottiPriceHistoryCard } from './NativeChatPegolottiPriceHistoryCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

vi.mock('@/components/pegolotti/PegolottiInvoicePreview', () => ({
  PegolottiInvoicePreview: ({ invoice }: { invoice: { page?: number } | null }) =>
    invoice ? <div role="dialog" data-page={invoice.page} /> : null
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState({ activeOrcaProfileId: null })
})

it('opens the exact PDF page and carries the same document line to the price history', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'cafe' })
  vi.stubGlobal('api', { pegolotti: {} })
  const readInvoicePdf = vi.fn(async () => 'test PDF bytes')
  const current = {
    id: 'pdf-2',
    label: 'FA-2',
    date: '2026-11-06',
    line: 3,
    page: 4,
    quantity: 1,
    totalCents: 130
  }
  const previous = {
    id: 'pdf-1',
    label: 'FA-1',
    date: '2026-11-01',
    line: 2,
    page: 2,
    quantity: 1,
    totalCents: 130
  }
  render(
    <NativeChatPegolottiPriceHistoryCard
      api={{ readInvoicePdf }}
      result={{
        kind: 'document-price-history',
        source: 'invoice',
        supplierId: 'metro',
        supplierName: 'METRO',
        reference: null,
        name: 'Farine',
        unit: 'colis',
        taxBasis: 'HT',
        packaging: null,
        amountMicros: 1_300_001,
        previousAmountMicros: 1_300_000,
        document: current,
        previousDocument: previous
      }}
    />
  )

  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le PDF de la facture FA-2 page 4' }))
  expect(readInvoicePdf).toHaveBeenCalledExactlyOnceWith('pdf-2')
  expect((await screen.findByRole('dialog')).getAttribute('data-page')).toBe('4')
  const follow = vi.fn()
  window.addEventListener(PEGOLOTTI_NAVIGATION_REQUEST, follow, { once: true })
  fireEvent.click(screen.getByRole('button', { name: 'Voir dans Suivi des prix' }))
  expect(follow.mock.calls[0]?.[0].detail).toEqual({
    destination: 'prices',
    supplierId: 'metro',
    priceFocus: {
      profileId: 'cafe',
      supplierId: 'metro',
      source: 'invoice',
      documentId: 'pdf-2',
      line: 3
    }
  })
})

it('routes a command quote by supplier and the exact stored order id', () => {
  useAppStore.setState({ activeOrcaProfileId: 'cafe' })
  vi.stubGlobal('api', { pegolotti: {} })
  const readInvoicePdf = vi.fn(async () => 'test PDF bytes')
  const current = {
    id: 'cmd-2',
    label: 'BON-2',
    date: '2026-11-06',
    line: 3,
    quantity: 1,
    totalCents: 130
  }
  const previous = { ...current, id: 'cmd-1', label: 'BON-1', date: '2026-11-01', line: 2 }
  render(
    <NativeChatPegolottiPriceHistoryCard
      api={{ readInvoicePdf }}
      result={{
        kind: 'document-price-history',
        source: 'order',
        supplierId: 'halal-food-service',
        supplierName: 'Halal Food Service',
        reference: 'F-3',
        name: 'Farine',
        unit: 'colis',
        taxBasis: 'HT',
        packaging: null,
        amountMicros: 1_300_001,
        previousAmountMicros: 1_300_000,
        document: current,
        previousDocument: previous
      }}
    />
  )
  const follow = vi.fn()
  window.addEventListener(PEGOLOTTI_NAVIGATION_REQUEST, follow, { once: true })
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la commande BON-2' }))
  expect(follow.mock.calls[0]?.[0].detail).toEqual({
    destination: 'orders',
    supplierId: 'halal-food-service',
    orderFocus: { profileId: 'cafe', id: 'cmd-2' }
  })
  expect(readInvoicePdf).not.toHaveBeenCalled()
})
