// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiInvoiceReviewChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import {
  NativeChatVisualOwnerContext,
  type NativeChatVisualOwner
} from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiInvoiceReviewCard } from './NativeChatPegolottiInvoiceReviewCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

vi.mock('@/components/editor/pdf/PdfViewer', () => ({
  default: ({ content, initialPage }: { content: string; initialPage?: number }) => (
    <div data-testid="proof-pdf" data-page={initialPage}>
      {content}
    </div>
  )
}))

const active = useAppStore.getState().activeOrcaProfileId
const switching = useAppStore.getState().orcaProfileSwitching
afterEach(() => {
  cleanup()
  useAppStore.setState({ activeOrcaProfileId: active, orcaProfileSwitching: switching })
})

const proof = {
  kind: 'invoice-review',
  status: 'proposal',
  profileId: 'restaurant-a',
  supplierId: 'metro',
  invoiceId: 'invoice-47',
  invoiceNumber: 'FAC-47',
  sourceHash: 'a'.repeat(64),
  baselineHash: 'b'.repeat(64),
  recordedParserVersion: 1,
  parserVersion: 2,
  recordedStatus: 'partial',
  parsedStatus: 'complete',
  pages: 2,
  parsedLines: 1,
  lines: [
    {
      candidateLine: 1,
      page: 2,
      name: 'Farine 2 kg',
      reference: 'F-2',
      quantity: 5,
      unitPriceCents: 300,
      totalCents: 1500,
      taxBasis: 'HT'
    }
  ],
  confirmation: { candidateHash: 'c'.repeat(64), recordedLines: [] }
} satisfies PegolottiInvoiceReviewChatResult
const owner: NativeChatVisualOwner = {
  target: { kind: 'local' },
  sessionId: 'invoice-session',
  worktreeId: 'folder:invoice-agent'
}
type Api = Parameters<typeof NativeChatPegolottiInvoiceReviewCard>[0]['api']

function openCard(api: Api, review: PegolottiInvoiceReviewChatResult = proof): void {
  useAppStore.setState({ activeOrcaProfileId: proof.profileId, orcaProfileSwitching: false })
  render(
    <NativeChatVisualOwnerContext.Provider value={owner}>
      <NativeChatPegolottiInvoiceReviewCard review={review} api={api} />
    </NativeChatVisualOwnerContext.Provider>
  )
}

it('opens the exact PDF proof at the line page and confirms only the chosen correction', async () => {
  const readInvoicePdf = vi.fn(async () => 'original-pdf')
  const confirm = vi.fn<NonNullable<Api['confirmInvoiceCorrection']>>((input) =>
    Promise.resolve({
      ...input,
      confirmedAt: '2026-11-22T09:30:00.000Z',
      lines: [{ candidateLine: 1, savedLine: 1 }]
    })
  )
  openCard({ readInvoicePdf, confirmInvoiceCorrection: confirm })
  expect(screen.queryByRole('button', { name: 'Confirmer les lignes vérifiées' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Voir Farine 2 kg à la page 2' }))
  const dialog = await screen.findByRole('dialog')
  const pdf = await within(dialog).findByTestId('proof-pdf')
  expect(pdf.textContent).toBe('original-pdf')
  expect(pdf.getAttribute('data-page')).toBe('2')
  expect(readInvoicePdf).toHaveBeenCalledExactlyOnceWith('invoice-47', {
    profileId: 'restaurant-a',
    supplierId: 'metro',
    invoiceId: 'invoice-47',
    sourceHash: 'a'.repeat(64)
  })
  expect(confirm).not.toHaveBeenCalled()

  const decision = within(dialog).getByRole('combobox', {
    name: 'Décision pour Farine 2 kg, ligne 1'
  })
  fireEvent.keyDown(decision, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: 'Ajouter la ligne' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer les lignes vérifiées' }))
  await within(dialog).findByText('1 ligne vérifiée enregistrée.')
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    commandId: expect.any(String),
    profileId: 'restaurant-a',
    supplierId: 'metro',
    invoiceId: 'invoice-47',
    confirmed: true,
    sourceHash: 'a'.repeat(64),
    baselineHash: 'b'.repeat(64),
    candidateHash: 'c'.repeat(64),
    lines: [{ candidateLine: 1, replacesLine: null }]
  })
})

it('discards a late exact-file read when the restaurant is switched', async () => {
  const content = Promise.withResolvers<string>()
  const readInvoicePdf = vi.fn(() => content.promise)
  openCard({ readInvoicePdf })
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier sur le PDF' }))
  expect(readInvoicePdf).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ activeOrcaProfileId: 'restaurant-b' }))
  await act(async () => content.resolve('late-paid-invoice'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('late-paid-invoice')).toBeNull()
})

it('keeps historical evidence without opening the disk of the newly active restaurant', () => {
  const readInvoicePdf = vi.fn(async () => 'should-not-open')
  openCard({ readInvoicePdf }, { ...proof, profileId: undefined })
  expect(screen.getByText('Farine 2 kg')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Voir Farine 2 kg à la page 2' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Vérifier sur le PDF' })).toBeNull()
  expect(readInvoicePdf).not.toHaveBeenCalled()
})
