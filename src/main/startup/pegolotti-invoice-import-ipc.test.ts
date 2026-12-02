import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import type { PegolottiService } from '../pegolotti'
import type { PegolottiManualInvoiceImportResult } from '../../shared/pegolotti'
import { registerPegolottiInvoiceImportIpc } from './pegolotti-invoice-import-ipc'

const host = vi.hoisted(() => ({
  receive: {} as {
    import?: (
      event: IpcMainInvokeEvent,
      supplier: string,
      scope?: unknown
    ) => Promise<PegolottiManualInvoiceImportResult>
  },
  showDialog: vi.fn(),
  readPdf: vi.fn(),
  state: {
    activeOrcaProfile: { profile: { id: 'profile-invoices' } },
    mainWindow: { isDestroyed: () => false }
  }
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (_channel: string, run: typeof host.receive.import) => {
      host.receive.import = run
    }
  }
}))
vi.mock('./main-process-state', () => ({ mainProcessState: host.state }))
vi.mock('../ipc/dialogs/single-flight-open-dialog', () => ({
  showSingleFlightOpenDialog: host.showDialog
}))
vi.mock('../pegolotti/manual-supplier-invoices', () => ({ readManualInvoicePdfs: host.readPdf }))

const sender = { senderFrame: {} } as unknown as IpcMainInvokeEvent

beforeEach(() => {
  vi.resetAllMocks()
  host.showDialog.mockResolvedValue({ canceled: false, filePaths: ['/fixture.pdf'] })
  host.readPdf.mockResolvedValue({ invoices: [], rejected: 0 })
})

it('rejects another profile at the native picker boundary', async () => {
  registerPegolottiInvoiceImportIpc(
    () => {},
    () => {
      throw new Error('Autre service interdit.')
    }
  )
  await expect(
    host.receive.import!(sender, 'halal-food-service', { profileId: 'other' })
  ).rejects.toThrow('profil d’origine')
  expect(host.showDialog).not.toHaveBeenCalled()
})

it('rejects a supplier whose capability changed after the person chose the PDF', async () => {
  const storeImport = vi.fn()
  let mode = 'manual'
  host.showDialog.mockImplementation(async () => {
    mode = 'portal'
    return { canceled: false, filePaths: ['/fixture.pdf'] }
  })
  const service = {
    readSupplierAutomation: async () => ({
      supplier: { id: 'halal-food-service', invoiceImport: mode }
    }),
    importManualInvoices: storeImport
  } as unknown as PegolottiService
  registerPegolottiInvoiceImportIpc(
    () => {},
    () => service
  )
  await expect(
    host.receive.import!(sender, 'halal-food-service', { profileId: 'profile-invoices' })
  ).rejects.toThrow('L’import manuel de ce fournisseur est indisponible.')
  expect(storeImport).not.toHaveBeenCalled()
})
