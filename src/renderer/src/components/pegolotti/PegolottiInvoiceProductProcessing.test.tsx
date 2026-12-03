// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useBotLinkItemTarget } from '@/lib/agent-session/open/bot-link-item-target'
import { useAppStore } from '@/store'
import type { InvoiceProductProcessingReceipt } from '../../../../shared/pegolotti-invoice-product-processing'
import type { PegolottiProductReviewActivityUpdate } from '../../../../shared/pegolotti-product-review-activity'
import { PegolottiInvoiceProductProcessing } from './PegolottiInvoiceProductProcessing'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const { openPegolottiConversation } = vi.hoisted(() => ({ openPegolottiConversation: vi.fn() }))
vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation
}))

const originalProfile = useAppStore.getState().activeOrcaProfileId
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState({ activeOrcaProfileId: originalProfile })
  useBotLinkItemTarget.setState({ target: null, prompt: null })
})

it('opens the operation for the selected row even when the invoices include the same item name', async () => {
  const receipt = {
    invoiceId: 'the-pdf',
    orderId: 'invoice-the-pdf',
    source: 'manual',
    sourceHash: 'a'.repeat(64),
    analysisHash: 'b'.repeat(64),
    status: 'examined',
    entries: [
      {
        lineNumber: 1,
        page: 2,
        caseId: 'd'.repeat(64),
        evidenceRevision: 'e'.repeat(64),
        name: 'Farine',
        hasDelivery: true,
        status: 'assigned'
      },
      {
        lineNumber: 2,
        page: 3,
        caseId: 'f'.repeat(64),
        evidenceRevision: '0'.repeat(64),
        name: 'Farine',
        hasDelivery: true,
        status: 'proposal'
      }
    ],
    afterLine: null
  } satisfies InvoiceProductProcessingReceipt
  const target = {
    sessionId: '25d15038-a4f7-4cde-9816-a313b4dc4e7c',
    itemId: 'orca:second-delivery',
    worktreeId: 'folder:products'
  }
  const open = vi.fn().mockResolvedValue(target)
  useAppStore.setState({ activeOrcaProfileId: 'restaurant' })
  vi.stubGlobal('api', {
    pegolotti: {
      invoiceProductProcessing: vi.fn().mockResolvedValue(receipt),
      openInvoiceProductProcessing: open
    }
  })
  openPegolottiConversation.mockImplementation(async ({ onOpened }) => onOpened?.())
  render(
    <PegolottiInvoiceProductProcessing
      supplierId="metro"
      document={{ kind: 'order', id: 'invoice-the-pdf' }}
    />,
    { wrapper: TooltipProvider }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Suivre le rapprochement des produits' }))
  const second = (await screen.findAllByRole('listitem'))[1]!
  fireEvent.click(within(second).getByRole('button'))
  await waitFor(() =>
    expect(useBotLinkItemTarget.getState().target).toEqual({
      sessionId: target.sessionId,
      itemId: 'orca:second-delivery'
    })
  )
  expect(open).toHaveBeenCalledExactlyOnceWith({
    profileId: 'restaurant',
    supplierId: 'metro',
    document: { kind: 'order', id: 'invoice-the-pdf' },
    sourceHash: 'a'.repeat(64),
    analysisHash: 'b'.repeat(64),
    caseId: 'f'.repeat(64),
    evidenceRevision: '0'.repeat(64)
  })
})

it('refreshes the shown pages from the active profile and discards them if the original changes', async () => {
  let onProductActivity: ((entry: PegolottiProductReviewActivityUpdate) => void) | undefined
  let onSupplierChange: ((id: string) => void) | undefined
  const initial = {
    invoiceId: 'fac-1',
    orderId: 'invoice-fac-1',
    source: 'manual',
    sourceHash: 'a'.repeat(64),
    analysisHash: 'b'.repeat(64),
    status: 'examined',
    afterLine: 1,
    entries: [
      {
        caseId: 'c'.repeat(64),
        evidenceRevision: 'd'.repeat(64),
        lineNumber: 1,
        name: 'Farine',
        page: 2,
        hasDelivery: false,
        status: 'pending'
      }
    ]
  } satisfies InvoiceProductProcessingReceipt
  let originalChanged = false
  let productReviewDone = false
  useAppStore.setState({ activeOrcaProfileId: 'restaurant' })
  vi.stubGlobal('api', {
    pegolotti: {
      invoiceProductProcessing: async ({ afterLine }: { afterLine?: number }) => {
        if (originalChanged) {
          return {
            ...initial,
            sourceHash: 'f'.repeat(64),
            afterLine: null,
            entries: [{ ...initial.entries[0], name: 'Farine de blé' }]
          }
        }
        return afterLine === 1
          ? {
              ...initial,
              afterLine: null,
              entries: [
                {
                  ...initial.entries[0],
                  caseId: 'e'.repeat(64),
                  name: 'Colis d’huile',
                  lineNumber: 2,
                  status: productReviewDone ? 'proposal' : 'assigned'
                }
              ]
            }
          : initial
      },
      openInvoiceProductProcessing: vi.fn(),
      onSupplierChange: (callback: typeof onSupplierChange) => {
        onSupplierChange = callback
        return () => {
          onSupplierChange = undefined
        }
      },
      productReviewActivity: async () => ({ profileId: 'other-restaurant', activity: null }),
      onProductReviewActivity: (callback: typeof onProductActivity) => {
        onProductActivity = callback
        return () => {
          onProductActivity = undefined
        }
      }
    }
  })
  render(
    <PegolottiInvoiceProductProcessing
      supplierId="metro"
      document={{ kind: 'invoice', id: 'fac-1' }}
    />,
    { wrapper: TooltipProvider }
  )
  const follow = screen.getByRole('button', { name: 'Suivre le rapprochement des produits' })
  fireEvent.click(follow)
  fireEvent.click(await screen.findByRole('button', { name: 'Dossiers suivants' }))
  await screen.findByText('Colis d’huile')
  productReviewDone = true
  await act(async () => onProductActivity?.({ profileId: 'other-restaurant', activity: null }))
  expect(screen.queryByText(/Proposition enregistrée/u)).toBeNull()
  await act(async () => onProductActivity?.({ profileId: 'restaurant', activity: null }))
  expect(await screen.findByText(/Proposition enregistrée/u)).toBeTruthy()
  expect(screen.getByText('Farine')).toBeTruthy()

  originalChanged = true
  await act(async () => onSupplierChange?.('bullays'))
  expect(screen.queryByText('Farine de blé')).toBeNull()
  await act(async () => onSupplierChange?.('metro'))
  expect(await screen.findByText('Farine de blé')).toBeTruthy()
  expect(screen.queryByText('Colis d’huile')).toBeNull()
  fireEvent.click(follow)
  expect(onProductActivity).toBeUndefined()
  expect(onSupplierChange).toBeUndefined()
})
