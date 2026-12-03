// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PEGOLOTTI_NAVIGATION_REQUEST } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import { NativeChatPegolottiSupplierCard } from './NativeChatPegolottiSupplierCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('expands the fetched invoices in the chat and keeps their filters when opening Factures', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigate = vi.fn()
  window.addEventListener(PEGOLOTTI_NAVIGATION_REQUEST, navigate)
  try {
    render(
      <NativeChatPegolottiSupplierCard
        result={{
          kind: 'invoices',
          supplierId: 'metro',
          total: 7,
          filters: { from: '2026-10-01', to: '2026-10-31', query: 'MET-2026' },
          invoices: Array.from({ length: 7 }, (_, index) => ({
            id: `pdf-${index + 1}`,
            number: `MET-2026-${index + 1}`,
            issuedOn: '2026-10-01',
            totalCents: 1000,
            currency: 'EUR'
          }))
        }}
      />
    )
    expect(screen.queryByText('MET-2026-7')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Afficher 7 factures' }))
    expect(screen.getByText('MET-2026-7')).toBeTruthy()
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir Factures' }))
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        detail: {
          destination: 'invoices',
          supplierId: 'metro',
          filters: { from: '2026-10-01', to: '2026-10-31', query: 'MET-2026' }
        }
      })
    )
  } finally {
    window.removeEventListener(PEGOLOTTI_NAVIGATION_REQUEST, navigate)
  }
})

it('revalidates both invoice revisions before opening the native relation form', async () => {
  const previousProfile = useAppStore.getState().activeOrcaProfileId
  useAppStore.setState({ activeOrcaProfileId: 'recipe-profile', orcaProfileSwitching: false })
  const sourceHash = 'a'.repeat(64)
  const targetHash = 'b'.repeat(64)
  const proof = {
    source: { id: 'source', hash: sourceHash, revision: 4 },
    target: { id: 'target', hash: targetHash, revision: 7 },
    sourceTitle: 'AV-36',
    targetTitle: 'F-101',
    expectedEvent: null,
    expectedRevision: 8
  }
  const previewInvoiceRelation = vi
    .fn()
    .mockResolvedValueOnce({ ...proof, target: { ...proof.target, revision: 8 } })
    .mockResolvedValueOnce(proof)
  const readInvoicePdf = vi.fn().mockResolvedValue('PDF source recette')
  const confirmInvoiceRelation = vi.fn()
  vi.stubGlobal('api', {
    pegolotti: {
      previewInvoiceRelation,
      readInvoicePdf,
      confirmInvoiceRelation,
      invoiceRelationTargets: async () => ({ items: [], linkedTarget: null })
    }
  })
  try {
    render(
      <NativeChatPegolottiSupplierCard
        result={{
          kind: 'invoice-relation-proposal',
          profileId: 'recipe-profile',
          supplierId: 'metro',
          invoiceId: 'source',
          targetId: 'target',
          relationKind: 'credit',
          action: 'attach',
          sourceHash,
          targetHash,
          sourceRevision: 4,
          targetRevision: 7,
          expectedEvent: null,
          expectedRevision: 8,
          sourceTitle: 'AV-36',
          targetTitle: 'F-101'
        }}
      />
    )
    const open = screen.getByRole('button', { name: 'Vérifier les deux pièces' })
    fireEvent.click(open)
    await screen.findByRole('alert')
    expect(readInvoicePdf).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(open)
    const sheet = await screen.findByRole('dialog', { name: 'AV-36' })
    expect(within(sheet).getByLabelText('Motif ou mention sur le PDF')).toBeTruthy()
    expect(readInvoicePdf).toHaveBeenCalledExactlyOnceWith('source', {
      profileId: 'recipe-profile',
      supplierId: 'metro',
      invoiceId: 'source',
      sourceHash
    })
    expect(confirmInvoiceRelation).not.toHaveBeenCalled()
  } finally {
    useAppStore.setState({ activeOrcaProfileId: previousProfile })
  }
})
