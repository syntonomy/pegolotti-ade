import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  pegolottiInvoiceOrderDecisionCommand,
  pegolottiInvoiceOrderDecisionScope
} from '../../shared/pegolotti-invoice-order-decision'
import type { PegolottiService } from '../pegolotti'

export function registerPegolottiInvoiceOrderDecisionIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, start?: boolean) => PegolottiService,
  assertCurrent: (scope: { profileId: string }) => void
): void {
  ipcMain.handle('pegolotti:invoiceOrderReview', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceOrderDecisionScope.parse(input)
    assertCurrent(scope)
    return service.invoiceWorkflow.orderReview(scope.supplierId, scope.invoiceId)
  })
  ipcMain.handle('pegolotti:confirmInvoiceOrder', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const { profileId, ...command } = pegolottiInvoiceOrderDecisionCommand.parse(input)
    assertCurrent({ profileId })
    return service.invoiceWorkflow.confirmOrder(command)
  })
}
