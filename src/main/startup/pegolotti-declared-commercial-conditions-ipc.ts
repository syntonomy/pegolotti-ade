import { translateMain } from '../i18n/main-i18n'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  declaredCommercialConfirmation,
  declaredCommercialEdit,
  declaredCommercialPreparation,
  declaredCommercialScope,
  declaredCommercialText,
  type PegolottiCommercialContractImportResult,
  type PegolottiDeclaredCommercialScope
} from '../../shared/pegolotti-declared-commercial-conditions'
import type { PegolottiService } from '../pegolotti'
import { showSingleFlightOpenDialog } from '../ipc/dialogs/single-flight-open-dialog'
import { readCommercialContractText } from '../pegolotti/commercial-contract-text'
import { mainProcessState as state } from './main-process-state'

export function registerPegolottiDeclaredCommercialConditionsIpc(
  fromMainWindow: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  function serviceFor(event: IpcMainInvokeEvent, scope: PegolottiDeclaredCommercialScope) {
    const service = fromMainWindow(event)
    if (
      state.activeOrcaProfile?.profile.id !== scope.profileId ||
      !service.liveSupplierIds().includes(scope.supplierId)
    ) {
      throw new Error('Le fournisseur n’est pas disponible dans ce profil.')
    }
    return service
  }

  ipcMain.handle('pegolotti:readDeclaredCommercialConditions', (event, raw: unknown) => {
    const scope = declaredCommercialScope.parse(raw)
    return serviceFor(event, scope).declaredCommercialConditions.read(scope.supplierId, {
      includeHistory: true
    })
  })
  ipcMain.handle('pegolotti:saveDeclaredCommercialConditions', (event, raw: unknown) => {
    const request = declaredCommercialText.parse(raw)
    return serviceFor(event, request).declaredCommercialConditions.save(request.supplierId, request)
  })
  ipcMain.handle(
    'pegolotti:importDeclaredCommercialContract',
    async (event, raw: unknown): Promise<PegolottiCommercialContractImportResult> => {
      const request = declaredCommercialEdit.parse(raw)
      const service = serviceFor(event, request)
      const owner = state.mainWindow
      const profile = state.activeOrcaProfile
      const sender = event.senderFrame
      function assertCurrent(): void {
        if (
          !owner ||
          owner.isDestroyed() ||
          state.mainWindow !== owner ||
          state.activeOrcaProfile !== profile ||
          !sender ||
          event.senderFrame !== sender ||
          serviceFor(event, request) !== service
        ) {
          throw new Error('Le profil du contrat a changé.')
        }
      }
      assertCurrent()
      if (
        (await service.declaredCommercialConditions.read(request.supplierId)).revision !==
        request.expectedRevision
      ) {
        throw new Error(
          'Cette déclaration a changé. Réouvre les conditions avant de choisir un contrat.'
        )
      }
      const choice = await showSingleFlightOpenDialog(
        {
          title: translateMain(
            'pegolotti.startup.pegolotti.declared.commercial.conditions.ipc.6fa414c51b',
            'Import a supplier agreement'
          ),
          properties: ['openFile'],
          filters: [{ name: 'Contrat PDF ou texte', extensions: ['pdf', 'txt'] }]
        },
        owner
      )
      assertCurrent()
      const [path] = choice.filePaths
      if (choice.canceled || !path) {
        return { status: 'cancelled' }
      }
      const reading = await readCommercialContractText(path)
      assertCurrent()
      if (reading.status !== 'read') {
        return reading
      }
      return {
        status: 'imported',
        view: await service.declaredCommercialConditions.importContract(
          request.supplierId,
          request.expectedRevision,
          reading
        )
      }
    }
  )
  ipcMain.handle('pegolotti:loadDeclaredCommercialConditionsExample', (event, raw: unknown) => {
    const request = declaredCommercialEdit.parse(raw)
    return serviceFor(event, request).declaredCommercialConditions.example(
      request.supplierId,
      request.expectedRevision
    )
  })
  ipcMain.handle('pegolotti:confirmDeclaredCommercialConditions', (event, raw: unknown) => {
    const request = declaredCommercialConfirmation.parse(raw)
    return serviceFor(event, request).declaredCommercialConditions.confirm(
      request.supplierId,
      request.revision,
      request.proposalId,
      { effectiveFrom: request.effectiveFrom, replacesVersionId: request.replacesVersionId }
    )
  })
  ipcMain.handle('pegolotti:prepareCommercialConditionsAssistant', async (event, raw: unknown) => {
    const request = declaredCommercialPreparation.parse(raw)
    const service = serviceFor(event, request)
    const { prepareCommercialConditionsAssistant } =
      await import('./pegolotti-commercial-conditions-assistant')
    if (serviceFor(event, request) !== service) {
      throw new Error('Le profil a changé.')
    }
    return prepareCommercialConditionsAssistant(
      request.profileId,
      request.supplierId,
      request.revision,
      request.amendment
    )
  })
}
