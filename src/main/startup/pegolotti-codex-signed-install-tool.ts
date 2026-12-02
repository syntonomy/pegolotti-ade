import { z } from 'zod'
import {
  PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL,
  pegolottiPrepareSignedInstallInput,
  type PegolottiSignedInstallChatCard
} from '../../shared/pegolotti-signed-install-chat'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { readPegolottiConnectorRepairTask } from '../pegolotti/connector-onboarding'
import { readPegolottiIncidentWorker } from '../pegolotti/incident-orchestration'
import {
  readSignedReleaseSource,
  readVerifiedSignedInstall
} from '../pegolotti/maintenance-signed-install-target'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { pegolottiMaintenanceContext } from './pegolotti-maintenance-operations'

const descriptor = {
  name: PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL,
  description:
    'À la demande du restaurateur, ouvre dans le chat la vérification et l’installation Windows d’une livraison signée liée à un incident précis. Retrouve l’incident dans consulter_incidents_pegolotti. La carte demande au restaurateur de choisir le dossier, puis de confirmer dans la fenêtre native. Présente les versions sans répéter les identifiants techniques.',
  inputSchema: z.toJSONSchema(pegolottiPrepareSignedInstallInput)
}

export function pegolottiCodexSignedInstallTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const principal = pegolottiPrincipalToolOrigin(runtime, origin)
    if (!principal) {
      return undefined
    }
    return {
      descriptor,
      async invoke(call) {
        const input = pegolottiPrepareSignedInstallInput.safeParse(call.arguments)
        const refused = (text: string) => ({ success: false, text })
        if (!input.success) {
          return refused('Précise l’incident concerné par la livraison.')
        }
        const isExpert = () => state.store?.getSettings().pegolottiExpertMode === true
        if (!isExpert()) {
          return refused('L’installation signée s’effectue en mode Expert.')
        }
        const { profileId } = principal
        const authority = principal.call(call)
        const isCurrent = () => authority.isCurrent() && isExpert()
        try {
          if (!isCurrent() || !(await authority.caller()) || !isCurrent()) {
            return refused('Ce profil ou la conversation a changé. Relance la demande.')
          }
          const { coordinator, incident, logs, assertCurrent } = pegolottiMaintenanceContext(
            runtime,
            profileId,
            getLogs(),
            input.data.incident,
            isCurrent
          )
          const worker = readPegolottiIncidentWorker(runtime, incident.id)
          if (
            !worker ||
            worker.runId !== coordinator.runId ||
            worker.status !== 'completed' ||
            worker.workerState !== 'succeeded' ||
            readPegolottiConnectorRepairTask(runtime, coordinator, incident)
          ) {
            return refused('Cet incident attend un correctif de bureau terminé.')
          }
          const scope = {
            profileId,
            incidentId: incident.id,
            taskId: worker.taskId,
            dispatchId: worker.dispatchId
          }
          const { maintenanceDelivery: journal } = logs
          if (journal.readActive(profileId)) {
            return refused('Une livraison est déjà en cours pour ce profil.')
          }
          const source = readSignedReleaseSource(journal, scope)
          if (!source) {
            return refused('Demande d’abord l’examen du correctif pour cet incident.')
          }
          const verified = readVerifiedSignedInstall(journal, scope)
          const review = journal.readSourceReview(scope)
          if (!verified && (review?.signedVersions || review?.delivery === 'rejected')) {
            return refused(
              'Cette livraison a déjà été traitée ou ne présente pas de retour attesté.'
            )
          }
          const card: PegolottiSignedInstallChatCard = verified
            ? { ...verified, kind: 'signed-install', stage: 'verified' }
            : { ...source, kind: 'signed-install', stage: 'verification-required' }
          assertCurrent()
          return { success: true, text: JSON.stringify(card) }
        } catch {
          return refused('La livraison n’est plus disponible pour cette mission.')
        }
      }
    }
  }
}
