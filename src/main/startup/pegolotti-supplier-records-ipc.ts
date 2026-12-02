import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { pegolottiInvoiceReviewRequestSchema } from '../../shared/pegolotti-invoice-review'
import type { PegolottiInvoiceVersionScope } from '../../shared/pegolotti-invoice-versions'
import type { PegolottiService } from '../pegolotti'

const supplierRecordsScope = z.enum([
  'suppliers',
  'invoices',
  'orders',
  'prices',
  'connections',
  'training'
])

export function registerPegolottiSupplierRecordsIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, start?: boolean) => PegolottiService,
  assertInvoiceVersionProfile: (scope: Pick<PegolottiInvoiceVersionScope, 'profileId'>) => void
): void {
  ipcMain.handle('pegolotti:snapshot', (event) => fromMainWindow(event).snapshot())
  ipcMain.handle('pegolotti:supplierRecords', (event, view: unknown) =>
    fromMainWindow(event).supplierRecords(supplierRecordsScope.parse(view))
  )
  ipcMain.handle('pegolotti:reconstructedOrderId', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceReviewRequestSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return service.reconstructedOrderId(scope.supplierId, scope.invoiceId)
  })
  ipcMain.handle('pegolotti:invoiceRecord', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceReviewRequestSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return service.invoiceRecord(scope.supplierId, scope.invoiceId)
  })
}
