import { readConnectorImportProgress } from './pegolotti-codex-connector-progress'
import { checkpointConnectorPortalObservation } from './pegolotti-codex-connector-workflow-observation'
import { connectorPortalToolDescription } from './pegolotti-codex-connector-portal-description'
import { z } from 'zod'
import { invokeConnectorObservationAction } from './pegolotti-codex-connector-observation-actions'
import { connectorPortalToolInput as input } from './pegolotti-codex-connector-portal-input'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { CONNECTOR_PORTAL_TOOL_NAME } from '../pegolotti/connector-onboarding-worker'
import {
  getConnectorPortalDiscovery,
  readConnectorDocumentDiagnosisPortal
} from '../pegolotti/connector-portal-onboarding'
import {
  ConnectorPortalObservationRedirectError,
  ConnectorPortalAgentActionError
} from '../pegolotti/connector-portal-observation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { SupplierLoginRequired } from '../pegolotti/supplier-adapter'
import {
  SupplierPortalContextError,
  SupplierPortalContractError,
  SupplierPortalHttpError,
  SupplierPortalTransportError
} from '../pegolotti/supplier-failure-log'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  activatePegolottiEasyCmdConnector,
  pegolottiConnectorStoreForProfile
} from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { createConnectorRepairPortalTool } from './pegolotti-codex-connector-repair-portal'

const unavailable = { success: false, text: 'Le portail authentifié demandé est indisponible.' }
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
          return unavailable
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
          return unavailable
        }
        const { profileId, request } = scope
        const diagnosis = request.repair
        if (parsed.data.suivi && !diagnosis) {
          const current = () =>
            !call.signal.aborted &&
            scope.isCurrent() &&
            scope.isCoordinatorCurrent() &&
            ['dispatched', 'completed'].includes(
              runtime.getOrchestrationDb().getTask(request.taskId, request.runId)?.status ?? ''
            )
          if (!current()) {
            return unavailable
          }
          const { rechercheLocale: query, signalerLectureLocale: reason } = parsed.data
          const progress = await readConnectorImportProgress(
            profileId,
            request.taskId,
            { origin: request.origin, dispatchId: scope.dispatchId, query, reason },
            { runtime, getLogs, current }
          )
          return current() ? progress : unavailable
        }
        const cache =
          cached?.dispatchId === scope.dispatchId
            ? cached
            : (cached = { dispatchId: scope.dispatchId, selfActivated: false })
        const ownsCall = () =>
          !call.signal.aborted &&
          scope.isCurrent() &&
          runtime.getOrchestrationDb().getTask(request.taskId, request.runId)?.status ===
            'dispatched'
        const delivery = diagnosis
          ? await pegolottiConnectorStoreForProfile(profileId).activeDelivery(diagnosis.supplierId)
          : null
        const replacementMatches =
          !diagnosis ||
          delivery?.dispatchId === diagnosis.replacesDispatchId ||
          (cache.selfActivated && delivery?.dispatchId === scope.dispatchId)
        const stillOwnsTask = (ownMutation = false) =>
          ownsCall() && scope.isCoordinatorCurrent(ownMutation) && replacementMatches
        if (!stillOwnsTask()) {
          return unavailable
        }
        try {
          const {
            sitePublic,
            connexion,
            pageRendue,
            chemin,
            script,
            catalogue,
            commandes,
            factures,
            documentsPrestaShop,
            activer,
            suivi,
            famille,
            renouveler
          } = parsed.data
          if (
            diagnosis &&
            (sitePublic ||
              connexion ||
              pageRendue ||
              activer ||
              catalogue ||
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
                    true,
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
            return stillOwnsTask() ? observed : unavailable
          }
          if (diagnosis) {
            await getPegolottiServiceForProfile(profileId).verifyConnectorPortalAccount(
              diagnosis.supplierId
            )
            if (!stillOwnsTask()) {
              return unavailable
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
            if (!stillOwnsTask()) {
              return unavailable
            }
          }
          if (activer) {
            const activated = await activatePegolottiEasyCmdConnector(
              profileId,
              request.taskId,
              scope.dispatchId,
              stillOwnsTask
            )
            cache.selfActivated ||= activated
            return (activated ? ownsCall() : stillOwnsTask())
              ? {
                  success: activated,
                  text: activated
                    ? 'Connecteur activé dans ADE. Les collectes du fournisseur démarrent automatiquement. Utilise suivi=true pour vérifier le résultat.'
                    : 'ADE n’a pas confirmé le protocole Easy CMD pour ce portail. Poursuis l’exploration de cette demande.'
                }
              : unavailable
          }
          const discovery = diagnosis
            ? cache.diagnosisPortal
            : getConnectorPortalDiscovery(profileId, request.taskId)
          if (!discovery) {
            return unavailable
          }
          const selection =
            catalogue === 'familles'
              ? ({ scope: catalogue } as const)
              : catalogue && famille
                ? ({ scope: catalogue, id: famille } as const)
                : undefined
          let evidence: unknown
          if (script) {
            evidence = await discovery.readScript(script, stillOwnsTask, parsed.data.scriptOffset)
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
            const page = await discovery.readEvidence(chemin, stillOwnsTask)
            evidence = diagnosis
              ? {
                  path: page.path,
                  links: page.links.map(({ path }) => path),
                  scripts: page.scripts
                }
              : page
          }
          if (!stillOwnsTask()) {
            return unavailable
          }
          await checkpointConnectorPortalObservation(scope, origin, parsed.data, evidence)
          return stillOwnsTask() ? { success: true, text: JSON.stringify(evidence) } : unavailable
        } catch (error) {
          if (!stillOwnsTask()) {
            return unavailable
          }
          const diagnosed =
            error instanceof ConnectorPortalAgentActionError ||
            error instanceof ConnectorPortalObservationRedirectError ||
            error instanceof SupplierLoginRequired ||
            error instanceof SupplierPortalContextError ||
            error instanceof SupplierPortalContractError ||
            error instanceof SupplierPortalHttpError ||
            error instanceof SupplierPortalTransportError
          return {
            success: false,
            text: diagnosed
              ? `${error.message} Essaie un autre parcours de lecture ou le catalogue public officiel.`
              : 'Ce parcours du portail n’a pas pu être observé. Essaie un autre lien de lecture ou le catalogue public officiel. Demande la réouverture du portail si la session a expiré.'
          }
        }
      }
    }
  }
}
