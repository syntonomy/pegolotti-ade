// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { PegolottiInvoicePreview } from './PegolottiInvoicePreview'
import { usePegolottiInvoiceOpening } from './use-pegolotti-invoice-opening'
import type { InvoiceVersionsApi } from './use-pegolotti-invoice-versions'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

vi.mock('../editor/pdf/PdfViewer', () => ({
  default: ({ content, initialPage }: { content: string; initialPage?: number }) => (
    <div data-testid="pdf-document" data-page={initialPage}>
      {content}
    </div>
  )
}))

vi.mock('./PegolottiInvoiceReviewEvidence', () => ({
  PegolottiInvoiceReviewEvidence: () => <button>Confirmer la relecture</button>
}))

afterEach(() => {
  cleanup()
  useAppStore.setState({ activeOrcaProfileId: null, orcaProfileSwitching: false })
})

const scope = { supplierId: 'metro', profileId: 'restaurant', invoiceId: 'invoice-4' } as const
const versionId = 'version-a0'
const oldVersionId = 'version-b1'
const observedAt = '2026-11-22T04:00:00.000Z'
const alternative = {
  id: versionId,
  number: 'FAC-4-R2',
  issuedOn: null,
  observedAt,
  totalCents: null,
  currency: 'EUR'
}

it('shows the alternate PDF with its date, hides review and returns to the original page', async () => {
  useAppStore.setState({ activeOrcaProfileId: scope.profileId })
  const invoiceVersions: NonNullable<InvoiceVersionsApi['invoiceVersions']> = vi.fn(
    async ({ before }) =>
      before === 31
        ? {
            items: [{ ...alternative, id: oldVersionId, number: 'FAC-4-R1' }],
            nextBefore: null
          }
        : { items: [alternative], nextBefore: 31 }
  )
  const readInvoiceVersionPdf = vi.fn(async () => 'alternative-pdf')

  render(
    <PegolottiInvoicePreview
      title="FAC-4"
      invoice={{
        openingId: 1,
        id: 'invoice-4',
        content: 'original-pdf',
        page: 3,
        versionScope: scope,
        review: {
          kind: 'invoice-review',
          status: 'ineligible',
          supplierId: 'metro',
          invoiceId: 'invoice-4'
        }
      }}
      api={{ invoiceVersions, readInvoiceVersionPdf }}
      onClose={() => {}}
      onRestoreFocus={() => {}}
    />
  )

  const openVersions = await screen.findByRole('button', { name: /Versions du PDF/ })
  expect(invoiceVersions).toHaveBeenCalledExactlyOnceWith(scope)
  expect((await screen.findByTestId('pdf-document')).textContent).toBe('original-pdf')
  fireEvent.click(openVersions)
  fireEvent.click(screen.getByRole('button', { name: /Voir plus de versions/ }))
  const earlierVersion = await screen.findByRole('button', { name: /FAC-4-R1/ })
  expect(invoiceVersions).toHaveBeenLastCalledWith({ ...scope, before: 31 })
  expect(earlierVersion.querySelector('time')?.dateTime).toBe(observedAt)
  fireEvent.click(earlierVersion)

  expect(await screen.findByText('alternative-pdf')).toBeTruthy()
  expect(readInvoiceVersionPdf).toHaveBeenCalledExactlyOnceWith({
    ...scope,
    versionId: oldVersionId
  })
  expect(screen.getByTestId('pdf-document').hasAttribute('data-page')).toBe(false)
  expect(screen.queryByRole('button', { name: 'Confirmer la relecture' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Retour au PDF original/ }))

  expect(await screen.findByText('original-pdf')).toBeTruthy()
  expect(screen.getByTestId('pdf-document').getAttribute('data-page')).toBe('3')
  expect(screen.getByRole('button', { name: 'Confirmer la relecture' })).toBeTruthy()
})

it('does not restore a late PDF from the previous restaurant after switching profiles', async () => {
  useAppStore.setState({ activeOrcaProfileId: scope.profileId })
  let resolvePdf: (content: string) => void = () => {}
  const result = new Promise<string>((resolve) => {
    resolvePdf = resolve
  })
  const readInvoicePdf = vi.fn((id: string) =>
    id === scope.invoiceId
      ? Promise.resolve('restaurant-original')
      : Promise.resolve('other-original')
  )
  const versionsApi = {
    invoiceVersions: vi.fn(async () => ({ items: [alternative], nextBefore: null })),
    readInvoiceVersionPdf: vi.fn(() => result)
  }

  function InvoiceOpening() {
    const { openInvoice, invoicePreview, closeInvoicePreview, restoreInvoiceFocus } =
      usePegolottiInvoiceOpening({ readInvoicePdf })
    return (
      <>
        <button onClick={() => void openInvoice('invoice-4', 'invoice', undefined, 'metro')}>
          Ouvrir la facture
        </button>
        <button onClick={() => void openInvoice('invoice-5')}>Ouvrir une autre facture</button>
        <PegolottiInvoicePreview
          invoice={invoicePreview}
          title={invoicePreview?.id ?? 'Facture'}
          api={versionsApi}
          onClose={closeInvoicePreview}
          onRestoreFocus={restoreInvoiceFocus}
        />
      </>
    )
  }

  render(<InvoiceOpening />)
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la facture' }))
  fireEvent.click(await screen.findByRole('button', { name: /Versions du PDF/ }))
  fireEvent.click(screen.getByRole('button', { name: /FAC-4-R2/ }))
  expect(versionsApi.readInvoiceVersionPdf).toHaveBeenCalledExactlyOnceWith({ ...scope, versionId })

  act(() => useAppStore.setState({ activeOrcaProfileId: 'other' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir une autre facture' }))
  expect(await screen.findByText('other-original')).toBeTruthy()
  await act(async () => resolvePdf('restaurant-alternative'))
  expect(screen.queryByText('restaurant-alternative')).toBeNull()
  expect(screen.getByTestId('pdf-document').textContent).toBe('other-original')
})
