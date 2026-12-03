import type { PegolottiService } from '../pegolotti'
import type { PegolottiInvoiceAnalysisUpdate } from '../../shared/pegolotti-invoice-analysis-activity'
import { mainProcessState as state } from './main-process-state'

export async function readPegolottiInvoiceAnalysisUpdate(
  service: PegolottiService,
  profileId: string,
  activity = service.invoiceAnalysisActivity()
): Promise<PegolottiInvoiceAnalysisUpdate> {
  const profile = state.activeOrcaProfile
  const backlog = activity
    ? undefined
    : await service.invoiceWorkflow.backlogFocus(service.liveSupplierIds())
  if (state.activeOrcaProfile !== profile || profile?.profile.id !== profileId) {
    throw new Error('Le profil Pegolotti a changé pendant la lecture de l’analyse.')
  }
  return { profileId, activity, ...(backlog && { backlog }) }
}

export function publishPegolottiInvoiceAnalysisActivity(
  update: PegolottiInvoiceAnalysisUpdate
): void {
  const window = state.mainWindow
  if (window && !window.isDestroyed() && state.activeOrcaProfile?.profile.id === update.profileId) {
    window.webContents.send('pegolotti:invoiceAnalysisActivityChanged', update)
  }
}
