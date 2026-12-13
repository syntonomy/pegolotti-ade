// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { PegolottiInvoice } from '../../../../shared/pegolotti'
import type { PegolottiSupplierRecords } from '../../../../shared/pegolotti-supplier-records'
import { PegolottiHome } from './PegolottiHome'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

vi.mock('../editor/pdf/PdfViewer', () => ({ default: () => <div /> }))

it('imports a PDF under the configured supplier and opens it without a known invoice number', async () => {
  const supplier = {
    description: '',
    lastSyncedAt: null,
    nextRunAt: null,
    monitoring: false,
    status: 'idle',
    error: null
  } as const
  const invoices: PegolottiInvoice[] = []
  const supplierRecords = vi.fn(async (): Promise<PegolottiSupplierRecords> => ({
    view: 'invoices',
    suppliers: [
      { ...supplier, id: 'bullays', name: 'Bullay’s', invoiceImport: 'portal' },
      {
        ...supplier,
        id: 'halal-food-service',
        name: 'Halal Food Service',
        invoiceImport: 'manual'
      }
    ],
    invoices: [...invoices]
  }))
  const importInvoices = vi.fn(async () => {
    invoices.push({
      id: 'manual-hfs-pdf',
      supplierId: 'halal-food-service',
      source: 'manual',
      fileName: 'facture-livraison.pdf',
      number: null,
      issuedOn: null,
      totalCents: null,
      currency: 'EUR'
    })
    return { cancelled: false, imported: 1, duplicates: 0, rejected: 0 }
  })
  const readInvoicePdf = vi.fn(async () => 'JVBERi0xLjQ=')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: PegolottiHome only calls these preload methods in this flow.
  const api = {
    supplierRecords,
    importInvoices,
    readInvoicePdf,
    onSupplierChange: () => () => {},
    invoiceInbox: {
      status: async () => ({ unsorted: 0 }),
      open: async () => {},
      onChange: () => () => {}
    }
  } as unknown as NonNullable<Window['api']['pegolotti']>

  render(
    <PegolottiHome
      api={api}
      view="invoices"
      expertMode={false}
      onOpenChat={() => {}}
      onOpenSupplierAgent={async () => {}}
    />,
    { wrapper: TooltipProvider }
  )

  fireEvent.click(await screen.findByRole('button', { name: 'Importer des PDF' }))
  expect(supplierRecords).toHaveBeenCalledWith('invoices')
  const pdf = await screen.findByRole('button', { name: 'facture-livraison.pdf' })
  expect(importInvoices).toHaveBeenCalledExactlyOnceWith('halal-food-service')
  fireEvent.click(pdf)
  await waitFor(() => expect(readInvoicePdf).toHaveBeenCalledExactlyOnceWith('manual-hfs-pdf'))
  expect(await screen.findByRole('dialog', { name: 'facture-livraison.pdf' })).toBeTruthy()
})

it('opens the exact supplier PDF in review from a profiled incident link', async () => {
  const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
  useAppStore.setState({ activeOrcaProfileId: 'restaurant', orcaProfileSwitching: false })
  try {
    const scope = { profileId: 'restaurant', supplierId: 'metro', invoiceId: 'metro-2' } as const
    const previewInvoiceReview = vi.fn(async () => ({
      supplierId: 'metro',
      invoiceId: 'metro-2',
      status: 'ineligible'
    }))
    const readInvoicePdf = vi.fn(async () => 'JVBERi0xLjQ=')
    const reconstructedOrderId = vi.fn(async () => 'order-metro-2')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: PegolottiHome only calls these preload methods in this flow.
    const api = {
      supplierRecords: async (): Promise<PegolottiSupplierRecords> => ({
        view: 'invoices',
        suppliers: [
          {
            id: 'metro',
            name: 'METRO',
            description: '',
            lastSyncedAt: null,
            nextRunAt: null,
            monitoring: false,
            status: 'idle',
            error: null
          }
        ],
        invoices: ['metro-1', 'metro-2'].map((id) => ({
          id,
          supplierId: 'metro',
          currency: 'EUR',
          number: id,
          issuedOn: null,
          totalCents: null
        }))
      }),
      previewInvoiceReview,
      readInvoicePdf,
      reconstructedOrderId,
      onSupplierChange: () => () => {},
      invoiceInbox: {
        status: async () => ({ unsorted: 0 }),
        open: async () => {},
        onChange: () => () => {}
      }
    } as unknown as NonNullable<Window['api']['pegolotti']>
    render(
      <PegolottiHome
        api={api}
        view="invoices"
        initialSupplier="metro"
        initialInvoiceFocus={{ id: 'metro-2', profileId: 'restaurant', mode: 'review' }}
        expertMode={false}
        onOpenChat={() => {}}
        onOpenSupplierAgent={async () => {}}
      />,
      { wrapper: TooltipProvider }
    )
    await waitFor(() => expect(readInvoicePdf).toHaveBeenCalledExactlyOnceWith('metro-2', scope))
    expect(
      await screen.findByRole('button', { name: 'Voir la commande reconstituée' })
    ).toBeTruthy()
    expect(reconstructedOrderId).toHaveBeenCalledExactlyOnceWith(scope)
    expect(previewInvoiceReview).toHaveBeenCalledExactlyOnceWith(scope)
    expect(await screen.findByRole('dialog', { name: 'metro-2' })).toBeTruthy()
  } finally {
    cleanup()
    useAppStore.setState({ activeOrcaProfileId, orcaProfileSwitching })
  }
})
