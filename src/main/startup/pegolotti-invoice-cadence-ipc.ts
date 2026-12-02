import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import { pegolottiInvoiceDownloadSettings } from '../../shared/pegolotti-invoice-download-settings'
import type { PegolottiService } from '../pegolotti'

function invoiceSupplierId(value: unknown) {
  if (!isPegolottiLiveSupplierId(value)) {
    throw new Error('Fournisseur inconnu.')
  }
  return value
}

export function registerPegolottiInvoiceCadenceIpc(
  fromMainWindow: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  ipcMain.handle('pegolotti:invoiceCadence', (event, supplier: unknown) =>
    fromMainWindow(event).invoiceDownloads.read(invoiceSupplierId(supplier))
  )
  ipcMain.handle('pegolotti:setInvoiceCadence', (event, supplier: unknown, settings: unknown) =>
    fromMainWindow(event).invoiceDownloads.set(
      invoiceSupplierId(supplier),
      pegolottiInvoiceDownloadSettings.parse(settings)
    )
  )
}
