// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiSupplier } from '../../../../shared/pegolotti'
import type { PegolottiSupplierRecords } from '../../../../shared/pegolotti-supplier-records'
import { PegolottiHome } from './PegolottiHome'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

vi.mock('../editor/pdf/PdfViewer', () => ({ default: () => <div /> }))

it('keeps the supplier portal available to open after the catalogue has released the session', async () => {
  let supplier: PegolottiSupplier = {
    id: 'metro',
    name: 'METRO',
    description: '',
    lastSyncedAt: null,
    nextRunAt: null,
    monitoring: false,
    status: 'done',
    connectionStatus: 'connected',
    error: null,
    portalBusy: { kind: 'catalogue', progress: { count: 30, total: 65, unit: 'variants' } }
  }
  const supplierRecords = async (): Promise<PegolottiSupplierRecords> => ({
    view: 'suppliers',
    suppliers: [supplier],
    overview: []
  })
  const connect = vi.fn(async () => {})
  let refresh = () => {}
  const api = {
    supplierRecords,
    connect,
    onSupplierChange: (listener: (id: 'metro') => void) => {
      refresh = () => listener('metro')
      return () => {}
    }
  } as unknown as NonNullable<Window['api']['pegolotti']>

  render(
    <PegolottiHome
      api={api}
      view="suppliers"
      initialSupplier="metro"
      expertMode={false}
      onOpenChat={() => {}}
      onOpenSupplierAgent={async () => {}}
    />
  )

  const portal = await screen.findByRole('button', { name: 'Ouvrir le portail' })
  expect(portal.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(portal)
  expect(connect).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Suivre l’import' }))
  const supplierTabs = within(screen.getByRole('tablist', { name: 'Fiche du fournisseur' }))
  expect(supplierTabs.getByRole('tab', { name: 'Imports', selected: true })).toBeDefined()

  supplier = { ...supplier, portalBusy: undefined }
  refresh()
  await waitFor(() => expect(portal.getAttribute('aria-disabled')).toBe('false'))
  fireEvent.click(portal)
  expect(connect).toHaveBeenCalledExactlyOnceWith('metro')
})
