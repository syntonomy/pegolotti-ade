import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { PEGOLOTTI_REQUEST_CONNECTOR_TOOL } from '../../shared/pegolotti-connector-checklist'
import type { PegolottiConnectorRequestCard } from '../../shared/pegolotti-connector-request-card'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { connectorRequestInput } from '../pegolotti/connector-request-input'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { pegolottiCodexMaintenanceOrigin } from './pegolotti-codex-maintenance-origin'
import { requestPegolottiConnectorInProfile } from './pegolotti-connector-request-ipc'
import { PegolottiConnectorPreparationError } from '../pegolotti/connector-authoring-coordinator'

const descriptor = {
  name: PEGOLOTTI_REQUEST_CONNECTOR_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.connector.tool.39a878bf1d',
      "At the restaurant owner's explicit request, delegate integration of a new supplier to the Connector Agent. Ask only for the name and official HTTPS portal address. Return the existing or created task. For a supplier whose connector is already active, it returns that connector's task; set nextVersion only when the owner explicitly asks to update it, which prepares a new version that replaces it once verified. ADE opens the official portal for sign-in and automatically starts the agent once the session is verified."
    )
  },
  inputSchema: z.toJSONSchema(connectorRequestInput)
}

function refused(text: string): { success: false; text: string } {
  return { success: false, text }
}

export function pegolottiCodexConnectorTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    const principal = pegolottiPrincipalToolOrigin(runtime, origin)
    const coordinator = principal
      ? undefined
      : await pegolottiCodexMaintenanceOrigin(runtime, getLogs, origin)
    const scope = principal ?? (coordinator?.role === 'connectors' ? coordinator : undefined)
    if (!scope) {
      return undefined
    }
    return {
      descriptor,
      async invoke(call) {
        const input = connectorRequestInput.safeParse(call.arguments)
        if (!input.success) {
          return refused('Indique le nom du fournisseur et l’adresse de son portail officiel.')
        }
        const { isCurrent, caller } = scope.call(call)
        const stale = 'Cette conversation a changé. Renvoie la demande depuis le profil actif.'
        try {
          if (!isCurrent() || !(await caller()) || !isCurrent()) {
            return refused(stale)
          }
          const result = await requestPegolottiConnectorInProfile(
            runtime,
            scope.profileId,
            input.data,
            getLogs,
            isCurrent
          )
          if (!isCurrent()) {
            return refused(stale)
          }
          if (!('task' in result)) {
            return refused(
              result.agent === 'sharing-required'
                ? 'L’Agent Connecteurs attend votre autorisation de partage avec le fournisseur d’IA. Ouvrez la demande dans Fournisseurs pour examiner cette autorisation avant de continuer.'
                : 'L’Agent Connecteurs est indisponible sur ce profil.'
            )
          }
          const { taskId, runId, status } = result.task
          const card: PegolottiConnectorRequestCard = {
            kind: 'connector-request',
            profileId: scope.profileId,
            name: input.data.name,
            task: { taskId, runId, status },
            agent: result.agent
          }
          return { success: true, text: JSON.stringify(card) }
        } catch (error) {
          return refused(
            isCurrent()
              ? JSON.stringify({
                  code: 'connector_request_unavailable',
                  stage:
                    error instanceof PegolottiConnectorPreparationError ? error.stage : 'request',
                  ...(error instanceof PegolottiConnectorPreparationError &&
                    error.code && { systemCode: error.code }),
                  message: translateMain(
                    'pegolotti.startup.connectorNative.requestUnavailable',
                    'Connector Agent preparation is unavailable. No supplier addition has been confirmed.'
                  )
                })
              : stale
          )
        }
      }
    }
  }
}
