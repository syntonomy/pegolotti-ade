import { readConnectorImportProgress } from './pegolotti-codex-connector-progress'
import { checkpointConnectorPortalObservation } from './pegolotti-codex-connector-workflow-observation'
import { connectorPortalToolDescription } from './pegolotti-codex-connector-portal-description'
import { z } from 'zod'
import {
  invokeConnectorObservationAction,
  readConnectorPage
} from './pegolotti-codex-connector-observation-actions'
import {
  connectorPortalToolInput as input,
  connectorPortalCatalogueSelection,
  connectorPortalTextRead
} from './pegolotti-codex-connector-portal-input'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import {
  CONNECTOR_PORTAL_TOOL_NAME,
  CONNECTOR_UNVERIFIED_SESSION_INSTRUCTIONS
} from '../pegolotti/connector-onboarding-worker'
import {
  connectorPortalSessionUnverified,
  getConnectorPortalDiscovery,
  readConnectorDocumentDiagnosisPortal
} from '../pegolotti/connector-portal-onboarding'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { createConnectorRepairPortalTool } from './pegolotti-codex-connector-repair-portal'
import { invokeConnectorNativeActivation } from './pegolotti-codex-connector-native-activation'
import { readConnectorOrderEntry as readOrderEntry } from './pegolotti-codex-connector-cart-review'
import {
  connectorPortalOwnership,
  connectorPortalUnavailable as unavailable
} from './pegolotti-codex-connector-portal-ownership'
import { connectorPortalFailureResponse } from './pegolotti-codex-connector-portal-failure'

export function pegolottiCodexConnectorPortalTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    const initial = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin, {
      allowLegacy: true,
      allowCompleted: true
    })
    if (!initial || !['dispatched', 'completed'].includes(initial.request.status)) {
      return
    }
    if (initial.request.repair && !initial.request.repair.diagnosis) {
      return createConnectorRepairPortalTool(runtime, getLogs, origin)
    }
    let cached:
      | {
          dispatchId: string
          selfActivated: boolean
          diagnosisPortal?: Awaited<ReturnType<typeof readConnectorDocumentDiagnosisPortal>>
        }
      | undefined
    return {
      descriptor: {
        name: CONNECTOR_PORTAL_TOOL_NAME,
        get description() {
          return connectorPortalToolDescription(Boolean(initial.request.repair))
        },
        inputSchema: z.toJSONSchema(input)
      },
      async invoke(call) {
        const parsed = input.safeParse(call.arguments)
        if (
          !parsed.success ||
          call.signal.aborted ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence
        ) {
          return unavailable('call-mismatch')
        }
        const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin, {
          allowLegacy: true,
          allowCompleted: true
        }).catch(() => undefined)
        if (
          !scope ||
          scope.profileId !== initial.profileId ||
          scope.request.taskId !== initial.request.taskId ||
          (scope.request.repair && !scope.request.repair.diagnosis)
        ) {
          return unavailable('worker-scope')
        }
        const { profileId, request } = scope
        const diagnosis = request.repair
        const taskStatus = () =>
          runtime.getOrchestrationDb().getTask(request.taskId, request.runId)?.status
        if (parsed.data.suivi && !diagnosis) {
          const following = connectorPortalOwnership({
            signal: call.signal,
            scope,
            taskStatus,
            statuses: ['dispatched', 'completed']
          })
          const refusal = following.refusal()
          if (refusal) {
            return refusal
          }
          const { rechercheLocale: query, signalerLectureLocale: reason } = parsed.data
          const progress = await readConnectorImportProgress(
            profileId,
            request.taskId,
            { origin: request.origin, dispatchId: scope.dispatchId, query, reason },
            { runtime, getLogs, current: following.owns }
          )
          return following.guard(progress)
        }
        const cache =
          cached?.dispatchId === scope.dispatchId
            ? cached
            : (cached = { dispatchId: scope.dispatchId, selfActivated: false })
        const delivery = diagnosis
          ? await pegolottiConnectorStoreForProfile(profileId).activeDelivery(diagnosis.supplierId)
          : null
        const replacementMatches =
          !diagnosis ||
          delivery?.dispatchId === diagnosis.replacesDispatchId ||
          (cache.selfActivated && delivery?.dispatchId === scope.dispatchId)
        const ownership = connectorPortalOwnership({
          signal: call.signal,
          scope,
          taskStatus,
          statuses: ['dispatched'],
          replacementMatches
        })
        const { ownsCall, owns: stillOwnsTask, guard, refusal, loss } = ownership
        const refused = refusal()
        if (refused) {
          return refused
        }
        try {
          const {
            chemin,
            script,
            catalogue,
            commandes,
            factures,
            commande,
            documentsPrestaShop,
            activer,
            suivi,
            renouveler
          } = parsed.data
          if (
            diagnosis &&
            (parsed.data.sitePublic ||
              parsed.data.connexion ||
              parsed.data.pageRendue ||
              activer ||
              catalogue ||
              commande ||
              suivi ||
              documentsPrestaShop)
          ) {
            return {
              success: false,
              text: 'Cette tâche est limitée à la lecture des commandes et factures.'
            }
          }
          const observed = await invokeConnectorObservationAction(parsed.data, {
            runtime,
            profileId,
            taskId: request.taskId,
            dispatchId: scope.dispatchId,
            signal: call.signal,
            isCurrent: stillOwnsTask,
            preparePortal: diagnosis
              ? undefined
              : async () => {
                  const { openPegolottiConnectorPortal } =
                    await import('./pegolotti-connector-request-ipc')
                  await openPegolottiConnectorPortal(
                    runtime,
                    profileId,
                    getLogs,
                    request.taskId,
                    'worker',
                    stillOwnsTask
                  )
                }
          })
          if (observed) {
            if (observed.success && stillOwnsTask()) {
              let value: unknown
              try {
                value = JSON.parse(observed.text)
              } catch {
                value = undefined
              }
              await checkpointConnectorPortalObservation(scope, origin, parsed.data, value)
            }
            return guard(observed)
          }
          if (diagnosis) {
            await getPegolottiServiceForProfile(profileId).verifyConnectorPortalAccount(
              diagnosis.supplierId
            )
            const accountRefusal = refusal()
            if (accountRefusal) {
              return accountRefusal
            }
            cache.diagnosisPortal ??= await readConnectorDocumentDiagnosisPortal(
              {
                profileId,
                name: request.name,
                origin: request.origin,
                portal: request.portal
              },
              stillOwnsTask
            )
            const portalRefusal = refusal()
            if (portalRefusal) {
              return portalRefusal
            }
          }
          if (activer) {
            const result = await invokeConnectorNativeActivation(
              scope,
              origin,
              stillOwnsTask,
              ownsCall,
              undefined,
              loss
            )
            cache.selfActivated ||= result.activated
            return result.response
          }
          const discovery = diagnosis
            ? cache.diagnosisPortal
            : getConnectorPortalDiscovery(profileId, request.taskId)
          if (!discovery) {
            return unavailable('portal-discovery')
          }
          const selection = connectorPortalCatalogueSelection(parsed.data)
          let evidence: unknown
          if (script) {
            evidence = await discovery.readScript(
              script,
              stillOwnsTask,
              connectorPortalTextRead(parsed.data)
            )
          } else if (commande) {
            evidence = await readOrderEntry(scope, origin, commande, discovery, stillOwnsTask)
          } else if (documentsPrestaShop) {
            evidence = await discovery.verifyPrestaShopDocuments(
              documentsPrestaShop.compte,
              documentsPrestaShop.commandes,
              stillOwnsTask
            )
          } else if (factures) {
            evidence = await discovery.readInvoiceEvidence(stillOwnsTask, renouveler)
          } else if (commandes) {
            evidence = await discovery.readOrderEvidence(
              commandes === 'en-attente' ? 'pending' : 'validated',
              stillOwnsTask,
              renouveler
            )
          } else if (selection) {
            evidence = await discovery.readCatalogue(selection, stillOwnsTask)
          } else {
            const page = await readConnectorPage(
              discovery,
              chemin,
              stillOwnsTask,
              !!diagnosis,
              connectorPortalTextRead(parsed.data)
            )
            // The home read is where a resumed agent learns that the session is its own to judge.
            evidence =
              !chemin && !diagnosis && connectorPortalSessionUnverified(profileId, request.taskId)
                ? {
                    ...page,
                    session: 'unverified',
                    instruction: CONNECTOR_UNVERIFIED_SESSION_INSTRUCTIONS
                  }
                : page
          }
          const lost = refusal()
          if (lost) {
            return lost
          }
          await checkpointConnectorPortalObservation(scope, origin, parsed.data, evidence)
          return guard({ success: true, text: JSON.stringify(evidence) })
        } catch (error) {
          return connectorPortalFailureResponse(error, ownership)
        }
      }
    }
  }
}
