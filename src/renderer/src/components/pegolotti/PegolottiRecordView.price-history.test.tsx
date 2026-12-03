// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiTimelinePriceMovement } from '../../../../shared/pegolotti'
import { PegolottiRecordView } from './PegolottiRecordView'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

it('opens the unified history over the filtered table using the selected movement anchor', async () => {
  const product: PegolottiTimelinePriceMovement = {
    supplierId: 'bullays',
    reference: '42',
    name: 'Tomates',
    unit: 'kg',
    currency: 'EUR',
    amountCents: 350,
    previousAmountCents: 320,
    amountMicros: 3_500_000,
    previousAmountMicros: 3_200_000,
    observedAt: '2026-11-20',
    previousObservedAt: '2026-11-18T13:00:00.000Z',
    anchor: { supplierId: 'bullays', source: 'invoice', documentId: 'invoice-1', line: 1 }
  }
  const loadPriceMovements = vi.fn(async () => [product])
  const loadPriceSeries = vi.fn(async () => [
    { observedAt: '2026-11-18T13:00:00.000Z', amountMicros: 3_200_000, selected: false },
    { observedAt: '2026-11-20', amountMicros: 3_500_000, selected: true }
  ])
  render(
    <main>
      <PegolottiRecordView
        view="prices"
        suppliers={[{ id: 'bullays', name: 'Bullay’s', lastSyncedAt: null }]}
        loadPriceMovements={loadPriceMovements}
        loadPriceSeries={loadPriceSeries}
        refreshedDay="2026-11-20"
        documentRevision={1}
        invoices={[]}
        openInvoice={vi.fn()}
        openingInvoice={null}
        invoiceError={null}
      />
    </main>
  )

  const search = screen.getByRole<HTMLInputElement>('searchbox')
  fireEvent.change(search, { target: { value: 'Tomates' } })
  const productButton = await screen.findByRole('button', {
    name: 'Historique des prix de Tomates'
  })
  expect(screen.getByText('(+9,38 %)')).toBeTruthy()
  expect(loadPriceMovements).toHaveBeenCalledWith(90, 'all')
  fireEvent.click(productButton)

  const dialog = screen.getByRole('dialog', { name: 'Tomates' })
  await within(dialog).findByRole('img', { name: 'Courbe d’évolution du prix' })
  expect(loadPriceSeries).toHaveBeenCalledWith({
    supplierId: 'bullays',
    source: 'invoice',
    documentId: 'invoice-1',
    line: 1
  })
  expect(within(dialog).getByText('(+9,38 %)')).toBeTruthy()
  expect(productButton.closest('[hidden]')).toBeNull()

  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('searchbox')).toBe(search)
  expect(search.value).toBe('Tomates')
  await waitFor(() => expect(document.activeElement).toBe(productButton))
})

it('opens Suivi des prix with the requested date bounds, source and movement', async () => {
  const product: PegolottiTimelinePriceMovement = {
    supplierId: 'metro',
    reference: null,
    name: 'Sauce tomate',
    unit: 'kg',
    currency: 'EUR',
    amountCents: 350,
    previousAmountCents: 320,
    amountMicros: 3_500_000,
    previousAmountMicros: 3_200_000,
    observedAt: '2026-10-31',
    previousObservedAt: '2026-10-01',
    anchor: { supplierId: 'metro', source: 'invoice', documentId: 'invoice-1', line: 1 }
  }
  const loadPriceMovements = vi.fn(async () => [
    product,
    { ...product, name: 'Sauce future', observedAt: '2026-11-01' },
    { ...product, name: 'Sauce en baisse', previousAmountMicros: 3_600_000 },
    { ...product, name: 'Tomates entières' }
  ])
  render(
    <PegolottiRecordView
      view="prices"
      suppliers={[{ id: 'metro', name: 'METRO', lastSyncedAt: null }]}
      initialSupplier="metro"
      initialScreenFilters={{
        query: 'sauce',
        from: '2026-10-01',
        to: '2026-10-31',
        period: 7,
        source: 'invoice',
        movement: 'increase'
      }}
      loadPriceMovements={loadPriceMovements}
      loadPriceSeries={vi.fn()}
      refreshedDay="2026-11-25"
      documentRevision={1}
      invoices={[]}
      openInvoice={vi.fn()}
      openingInvoice={null}
      invoiceError={null}
    />
  )
  await screen.findByRole('button', { name: 'Historique des prix de Sauce tomate' })
  expect(loadPriceMovements).toHaveBeenCalledExactlyOnceWith('all', 'invoice')
  expect(
    screen.queryByRole('button', {
      name: /Historique des prix de (Sauce future|Sauce en baisse|Tomates entières)/
    })
  ).toBeNull()
})
