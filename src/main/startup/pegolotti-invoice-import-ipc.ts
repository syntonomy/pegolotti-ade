import { translateMain } from '../i18n/main-i18n'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiManualInvoiceImportResult
} from '../../shared/pegolotti'
import { pegolottiInvoiceImportScopeSchema } from '../../shared/pegolotti-invoice-queue-card'
import { showSingleFlightOpenDialog } from '../ipc/dialogs/single-flight-open-dialog'
import type { PegolottiService } from '../pegolotti'
import { readManualInvoicePdfs } from '../pegolotti/manual-supplier-invoice-pdfs'
import { mainProcessState as state } from './main-process-state'

export async function requirePegolottiManualInvoiceSupplier(
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId,
  assertCurrent: () => void
) {
  const { supplier } = await service.readSupplierAutomation(supplierId)
  assertCurrent()
  if (
    supplier.id !== supplierId ||
    supplier.connectorArchived ||
    supplier.invoiceImport !== 'manual'
  ) {
    throw new Error('L’import manuel de ce fournisseur est indisponible.')
  }
  return supplier
}

export function registerPegolottiInvoiceImportIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  serviceForProfile: (profileId: string) => PegolottiService
): void {
  ipcMain.handle(
    'pegolotti:importInvoices',
    async (
      event,
      value: unknown,
      rawScope?: unknown
    ): Promise<PegolottiManualInvoiceImportResult> => {
      requireMainWindow(event)
      if (!isPegolottiLiveSupplierId(value)) {
        throw new Error('Fournisseur inconnu.')
      }
      const supplierId = value
      const owner = state.mainWindow
      const profile = state.activeOrcaProfile
      if (!owner || !profile) {
        throw new Error('Le profil local est en cours de démarrage.')
      }
      const profileId = profile.profile.id
      const importError = 'L’import a été interrompu. Revenez au profil d’origine et réessayez.'
      const scope =
        rawScope === undefined ? undefined : pegolottiInvoiceImportScopeSchema.parse(rawScope)
      if (scope && scope.profileId !== profileId) {
        throw new Error(importError)
      }
      const service = serviceForProfile(profileId)
      const senderFrame = event.senderFrame
      const assertCurrent = (): void => {
        if (
          state.mainWindow !== owner ||
          owner.isDestroyed() ||
          state.activeOrcaProfile !== profile ||
          !senderFrame ||
          senderFrame !== event.senderFrame
        ) {
          throw new Error(importError)
        }
      }
      const assertManualImport = () =>
        requirePegolottiManualInvoiceSupplier(service, supplierId, assertCurrent)
      assertCurrent()
      if (scope) {
        await assertManualImport()
      }
      const result = await showSingleFlightOpenDialog(
        {
          title: translateMain(
            'pegolotti.startup.pegolotti.invoice.import.ipc.9d0315ab07',
            'Import invoice PDFs'
          ),
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        },
        owner
      )
      assertCurrent()
      if (result.canceled || !result.filePaths.length) {
        return { cancelled: true, imported: 0, duplicates: 0, rejected: 0 }
      }
      const { invoices, rejected } = await readManualInvoicePdfs(result.filePaths, assertCurrent)
      if (scope) {
        await assertManualImport()
      }
      assertCurrent()
      if (serviceForProfile(profileId) !== service) {
        throw new Error(importError)
      }
      return {
        cancelled: false,
        rejected,
        ...(await service.importManualInvoices(supplierId, invoices))
      }
    }
  )
}
