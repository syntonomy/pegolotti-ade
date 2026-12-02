import { z } from 'zod'
import { PEGOLOTTI_REQUEST_CONNECTOR_TOOL } from '../../shared/pegolotti-connector-checklist'
import type { PegolottiConnectorRequestCard } from '../../shared/pegolotti-connector-request-card'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { connectorRequestInput } from '../pegolotti/connector-request-input'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { pegolottiCodexMaintenanceOrigin } from './pegolotti-codex-maintenance-origin'
import { requestPegolottiConnectorInProfile } from './pegolotti-connector-request-ipc'

const descriptor = {
  name: PEGOLOTTI_REQUEST_CONNECTOR_TOOL,
  description:
    'À la demande explicite du restaurateur, confie l’intégration d’un nouveau fournisseur à l’Agent Connecteurs. Demande uniquement le nom et l’adresse HTTPS officielle du portail. Renvoie la tâche existante ou créée. ADE ouvre le portail officiel pour la connexion et lance automatiquement l’agent dès que la session est vérifiée.',
  inputSchema: z.toJSONSchema(connectorRequestInput)
}

function refused(text: string): { success: false; text: string } {
  return { success: false, text }
}

export function pegolottiCodexConnectorTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const principal = pegolottiPrincipalToolOrigin(runtime, origin)
    const coordinator = principal
      ? undefined
      : pegolottiCodexMaintenanceOrigin(runtime, getLogs, origin)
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
            return refused('L’Agent Connecteurs est indisponible sur ce profil.')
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
        } catch {
          return refused(
            isCurrent()
              ? 'La demande est indisponible. Vérifie l’adresse HTTPS officielle du fournisseur et réessaie.'
              : stale
          )
        }
      }
    }
  }
}
