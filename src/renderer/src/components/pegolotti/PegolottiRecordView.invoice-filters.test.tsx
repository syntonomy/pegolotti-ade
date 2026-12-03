// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiInvoice } from '../../../../shared/pegolotti'
import { PegolottiRecordView } from './PegolottiRecordView'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

it('applies the requested invoice supplier, exact inclusive dates and search together', () => {
  const invoice = (
    number: string,
    issuedOn: string,
    supplierId: PegolottiInvoice['supplierId'] = 'metro'
  ): PegolottiInvoice => ({
    id: `pdf-${number.toLowerCase()}`,
    number,
    issuedOn,
    supplierId,
    totalCents: 1000,
    currency: 'EUR'
  })
  render(
    <PegolottiRecordView
      view="invoices"
      suppliers={[
        { id: 'metro', name: 'METRO', lastSyncedAt: null },
        { id: 'bullays', name: 'Bullay’s', lastSyncedAt: null }
      ]}
      initialSupplier="metro"
      initialInvoiceFilters={{ from: '2026-10-01', to: '2026-10-31', query: 'MET-2026' }}
      invoices={[
        invoice('MET-2026-1', '2026-10-01'),
        invoice('MET-2026-2', '2026-10-31'),
        invoice('MET-2026-3', '2026-09-30'),
        invoice('MET-2026-4', '2026-11-01'),
        invoice('MET-2026-5', '2026-10-15', 'bullays'),
        invoice('OTHER-123', '2026-10-12')
      ]}
      loadPriceMovements={vi.fn()}
      loadPriceSeries={vi.fn()}
      refreshedDay="2026-11-25"
      documentRevision={1}
      openInvoice={vi.fn()}
      openingInvoice={null}
      invoiceError={null}
    />
  )
  expect(screen.getByText('MET-2026-1')).toBeTruthy()
  expect(screen.getByText('MET-2026-2')).toBeTruthy()
  expect(screen.queryByText('MET-2026-3')).toBeNull()
  expect(screen.queryByText('MET-2026-4')).toBeNull()
  expect(screen.queryByText('MET-2026-5')).toBeNull()
  expect(screen.queryByText('OTHER-123')).toBeNull()
})
