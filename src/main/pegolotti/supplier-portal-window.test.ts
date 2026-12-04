import { session } from 'electron'
import { expect, it, vi } from 'vitest'
import { resolveNativeEditTarget } from '../menu/app-menu-selection-item'
import { createSupplierPortalWindow } from './supplier-portal-window'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} })
    },
    webContents: { getFocusedWebContents: () => null },
    session: { fromPartition: () => ({}) },
    Menu: {}
  }
})

it('keeps supplier form editing in its own web contents instead of the app renderer', () => {
  const portal = createSupplierPortalWindow(
    'Fournisseur fictif',
    session.fromPartition('supplier-edit-fixture'),
    () => false
  )

  expect(resolveNativeEditTarget(portal)).toBe(portal.webContents)
})
