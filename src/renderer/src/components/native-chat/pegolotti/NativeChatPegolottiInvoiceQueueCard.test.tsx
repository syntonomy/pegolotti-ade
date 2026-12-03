// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PEGOLOTTI_NAVIGATION_REQUEST } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import type { PegolottiSupplier } from '../../../../../shared/pegolotti'
import type { PegolottiInvoiceQueueCard } from '../../../../../shared/pegolotti-invoice-queue-card'
import {
  NativeChatVisualOwnerContext,
  type NativeChatVisualOwner
} from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiInvoiceQueueCard } from './NativeChatPegolottiInvoiceQueueCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const supplier = {
  id: 'halal-food-service',
  name: 'Halal Food Service',
  description: '',
  invoiceImport: 'manual',
  lastSyncedAt: null,
  nextRunAt: null,
  monitoring: false,
  status: 'idle',
  error: null
} satisfies PegolottiSupplier
const result = {
  kind: 'invoice-queue',
  profileId: 'profile-invoices',
  supplierId: supplier.id,
  supplierName: supplier.name,
  invoiceImport: 'manual',
  stored: 13,
  complete: 12,
  partial: 1,
  unavailable: 0,
  pending: 0,
  reconstructedOrders: 11
} satisfies PegolottiInvoiceQueueCard

const active = useAppStore.getState().activeOrcaProfileId
const switching = useAppStore.getState().orcaProfileSwitching
afterEach(() => {
  cleanup()
  useAppStore.setState({ activeOrcaProfileId: active, orcaProfileSwitching: switching })
  vi.unstubAllGlobals()
})

type QueueApi = Parameters<typeof NativeChatPegolottiInvoiceQueueCard>[0]['api']
const owner: NativeChatVisualOwner = {
  target: { kind: 'local' },
  sessionId: 'session-invoices',
  worktreeId: 'workspace-invoices'
}

function renderQueue(api: QueueApi, profileId = result.profileId): void {
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  vi.stubGlobal('api', { pegolotti: api })
  render(
    <NativeChatVisualOwnerContext.Provider value={owner}>
      <NativeChatPegolottiInvoiceQueueCard result={result} api={api} />
    </NativeChatVisualOwnerContext.Provider>
  )
}

it('opens the native import for the selected supplier and links to its invoice list', async () => {
  const openDialog = vi.fn(async () => ({
    imported: 2,
    duplicates: 1,
    rejected: 0,
    cancelled: false
  }))
  renderQueue({
    importInvoices: openDialog,
    supplierInvoiceAnalysisProgress: async () => ({ ...result, stored: 15, pending: 2 })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Importer des PDF' }))
  await screen.findByText('2 PDF importés · 1 déjà enregistré')
  expect(openDialog).toHaveBeenCalledExactlyOnceWith('halal-food-service', {
    profileId: 'profile-invoices'
  })
  expect((await screen.findByText('15')).textContent).toBe('15')
  const navigation = new Promise((resolve) => {
    window.addEventListener(
      PEGOLOTTI_NAVIGATION_REQUEST,
      (event) => resolve((event as CustomEvent).detail),
      { once: true }
    )
  })
  fireEvent.click(screen.getByRole('button', { name: 'Voir les factures de Halal Food Service' }))
  await expect(navigation).resolves.toEqual({
    destination: 'invoices',
    supplierId: 'halal-food-service'
  })
})

it('keeps an old profile receipt visible without importing into the new profile', () => {
  const openDialog = vi.fn(async () => ({
    imported: 0,
    duplicates: 0,
    rejected: 0,
    cancelled: true
  }))
  renderQueue(
    {
      importInvoices: openDialog,
      supplierInvoiceAnalysisProgress: async () => result
    },
    'another-restaurant'
  )
  expect(screen.getByText('13').textContent).toBe('13')
  expect(screen.queryByRole('button', { name: 'Importer des PDF' })).toBeNull()
  expect(openDialog).not.toHaveBeenCalled()
})
