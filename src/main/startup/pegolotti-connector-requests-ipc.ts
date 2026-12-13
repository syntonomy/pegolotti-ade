import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { PegolottiConnectorRequestTarget } from '../../shared/pegolotti-connector-requests'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { readPegolottiConnectorRequests } from '../pegolotti/connector-request-overview'
import { createConnectorProgressReader } from '../pegolotti/connector-progress-reader'
import { projectConnectorProgress } from '../pegolotti/connector-progress'
import { readConnectorWorkflowOverview } from './pegolotti-connector-workflow-overview'
import { resumeConnectorWorkflowRecoveryForUser } from './pegolotti-connector-workflow-recovery'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  cancelPegolottiConnectorRequest,
  requireConnectorRequestTarget,
  retryPegolottiConnectorRequest
} from '../pegolotti/connector-request-lifecycle'
import { readConnectorPortalStatus } from '../pegolotti/connector-portal-onboarding'
import { confirmConnectorCartCheckedByOwner } from '../pegolotti/connector-cart-owner-check'
import { stopPegolottiConnectorWorker } from '../pegolotti/connector-worker-stop'
import { startPegolottiMaintenanceWorker } from '../pegolotti/incident-orchestration'
import { easyCmdActivationKey } from '../pegolotti/connector-easycmd-activation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { openPegolottiConnectorPortal } from './pegolotti-connector-request-ipc'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

const targetSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  taskId: z.string().regex(/^task_[a-f0-9]{12}$/),
  dispatchId: z
    .string()
    .regex(/^ctx_[a-f0-9]{12}$/)
    .nullable()
})
const pending = new WeakMap<OrcaRuntimeService, Set<string>>()
const progressReaders = new WeakMap<
  StructuredAgentSessionHost,
  ReturnType<typeof createConnectorProgressReader>
>()

export function registerPegolottiConnectorRequestsIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  getLogs: () => PegolottiLogStore
): void {
  async function context(event: IpcMainInvokeEvent) {
    requireMainWindow(event)
    const profileId = requirePegolottiActiveProfile()
    const { runtime, activeOrcaProfile: profile, store: profileStore } = state
    const assertProfile = () => {
      requireMainWindow(event)
      if (
        !runtime ||
        state.runtime !== runtime ||
        state.activeOrcaProfile !== profile ||
        state.store !== profileStore
      ) {
        throw new Error('Le profil a changé pendant la lecture des demandes.')
      }
    }
    assertProfile()
    if (!runtime || !profileStore?.isPegolottiDesktopProfile()) {
      throw new Error('Le profil Pegolotti est en cours de démarrage.')
    }
    await runtime.ensureStructuredAgentSessionHost()
    assertProfile()
    const records = getStructuredAgentSessionHost()?.deps.store
    const host = getStructuredAgentSessionHost()
    const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, getLogs())
    assertProfile()
    if (!snapshot || !records) {
      throw new Error('Le suivi des demandes de connecteurs est indisponible.')
    }
    const assertCurrent = () => {
      assertProfile()
      if (!snapshot.isCurrent() || getStructuredAgentSessionHost()?.deps.store !== records) {
        throw new Error('La coordination des demandes de connecteurs a changé.')
      }
    }
    return {
      runtime,
      profileId,
      profileStore,
      records,
      host,
      snapshot,
      assertCurrent,
      store: pegolottiConnectorStoreForProfile(profileId)
    }
  }
  async function overview(current: Awaited<ReturnType<typeof context>>) {
    let supplierRecords:
      | ReturnType<ReturnType<typeof getPegolottiServiceForProfile>['supplierRecords']>
      | undefined
    let readProgress = current.host ? progressReaders.get(current.host) : undefined
    if (!readProgress && current.host) {
      const host = current.host
      readProgress = createConnectorProgressReader((request) => host.history(request, 'own-agent'))
      progressReaders.set(host, readProgress)
    }
    const result = await readPegolottiConnectorRequests({
      ...current,
      coordinators: current.snapshot.coordinators,
      readWorkflow: (taskId, origin, dispatchId, receipt) =>
        readConnectorWorkflowOverview({
          taskId,
          origin,
          dispatchId,
          receipt,
          store: current.store,
          current: current.assertCurrent,
          readImport: async (supplierId) => {
            const service = getPegolottiServiceForProfile(current.profileId)
            supplierRecords ??= service.supplierRecords('suppliers')
            const [catalogue, records] = await Promise.all([
              service.commerce.state(supplierId),
              supplierRecords
            ])
            return {
              catalogue,
              supplier: records.suppliers.find((supplier) => supplier.id === supplierId)
            }
          }
        }),
      readProgress: async (scope, allowRead) => {
        const scoped = {
          ...scope,
          portalStatus: readConnectorPortalStatus(current.profileId, scope.taskId)
        }
        return readProgress ? readProgress(scoped, allowRead) : projectConnectorProgress(scoped, [])
      },
      readReceipt: (dispatchId) => current.store.read(dispatchId)
    })
    current.assertCurrent()
    return {
      ...result,
      requests: result.requests.map((request) => ({
        ...request,
        portalStatus: readConnectorPortalStatus(current.profileId, request.card.task.taskId)
      }))
    }
  }
  ipcMain.handle('pegolotti:connectorRequests', async (event) => overview(await context(event)))
  async function change(
    event: IpcMainInvokeEvent,
    input: unknown,
    action: 'cancel' | 'retry' | 'confirm-cart'
  ) {
    const target: PegolottiConnectorRequestTarget = targetSchema.parse(input)
    const current = await context(event)
    const { runtime, profileId, snapshot, assertCurrent } = current
    const coordinator = snapshot.coordinators.find((entry) => entry.runId === target.runId)
    if (target.profileId !== profileId || !coordinator) {
      throw new Error('Cette demande appartient à un autre profil.')
    }
    const busy = pending.get(runtime) ?? new Set<string>()
    if (busy.has(target.taskId)) {
      throw new Error('Cette demande est déjà en cours de modification.')
    }
    pending.set(runtime, busy)
    busy.add(target.taskId)
    try {
      const base = { runtime, profileId, coordinator, target, receipt: null, assertCurrent }
      requireConnectorRequestTarget(base)
      const receipt =
        (target.dispatchId ? await current.store.read(target.dispatchId) : null) ??
        (await current.store.read(easyCmdActivationKey(target.taskId)))
      const mutation = { ...base, receipt }
      requireConnectorRequestTarget(mutation)
      if (action === 'confirm-cart') {
        const request = readPegolottiConnectorTaskRequest(runtime, target.taskId)
        const confirmed =
          request &&
          (await confirmConnectorCartCheckedByOwner({
            store: current.store,
            taskId: target.taskId,
            origin: request.origin,
            current: () => Boolean(requireConnectorRequestTarget(mutation))
          }))
        if (!confirmed) {
          throw new Error('Cette demande n’attend plus de contrôle du panier fournisseur.')
        }
        if (coordinator.connectorMode === 'native') {
          // The recovery loop also picks the scheduled step up; this only avoids waiting for it.
          await resumeConnectorWorkflowRecoveryForUser(
            runtime,
            profileId,
            getLogs(),
            coordinator,
            target.taskId,
            () => {
              requireConnectorRequestTarget(mutation)
            }
          ).catch(() => 'unavailable')
        }
      } else if (action === 'cancel') {
        await cancelPegolottiConnectorRequest({
          ...mutation,
          stop: (dispatchId, guard) =>
            stopPegolottiConnectorWorker(runtime, coordinator, dispatchId, guard)
        })
      } else {
        const sharing = await readPegolottiConnectorSharingRequirement(
          runtime,
          profileId,
          pegolottiConnectorDirectoryForProfile(profileId),
          () => current.profileStore.getSettings(),
          () => {
            requireConnectorRequestTarget(mutation)
          },
          coordinator
        )
        if (sharing) {
          throw new Error(
            'Configure le compte IA et son partage dans Connexions avant de relancer.'
          )
        }
        const requestState = requireConnectorRequestTarget(mutation)
        const request = readPegolottiConnectorTaskRequest(runtime, target.taskId)
        if (
          request?.repair &&
          (await current.store.activeDelivery(request.repair.supplierId))?.dispatchId !==
            request.repair.replacesDispatchId
        ) {
          throw new Error('Le connecteur actif a changé depuis cette demande de réparation.')
        }
        requireConnectorRequestTarget(mutation)
        const workflow = await current.store.readWorkflow(target.taskId, request?.origin ?? '')
        requireConnectorRequestTarget(mutation)
        if (
          workflow?.recovery?.state === 'blocked' &&
          requestState.task.status !== 'blocked' &&
          receipt?.status !== 'activated' &&
          coordinator.connectorMode === 'native'
        ) {
          const result = await resumeConnectorWorkflowRecoveryForUser(
            runtime,
            profileId,
            getLogs(),
            coordinator,
            target.taskId,
            () => {
              requireConnectorRequestTarget(mutation)
            }
          )
          if (result === 'busy' || result === 'unavailable' || result === 'blocked') {
            throw new Error(
              'L’agent n’est pas disponible pour cette relance. Vérifie le suivi de la demande.'
            )
          }
        } else {
          await retryPegolottiConnectorRequest({
            ...mutation,
            prepare: async () => {
              await (request?.repair
                ? getPegolottiServiceForProfile(profileId).verifyConnectorPortalAccount(
                    request.repair.supplierId
                  )
                : openPegolottiConnectorPortal(runtime, profileId, getLogs, target.taskId, true))
            },
            start: async (task, previous, guard) => {
              await startPegolottiMaintenanceWorker(
                runtime,
                coordinator,
                task,
                app.getVersion(),
                guard,
                previous
              )
            }
          })
        }
      }
      assertCurrent()
      refreshPegolottiConnectorActivation()
      publishPegolottiLogs(profileId)
      return await overview(current)
    } finally {
      busy.delete(target.taskId)
    }
  }
  ipcMain.handle('pegolotti:cancelConnectorRequest', (event, input: unknown) =>
    change(event, input, 'cancel')
  )
  ipcMain.handle('pegolotti:retryConnectorRequest', (event, input: unknown) =>
    change(event, input, 'retry')
  )
  ipcMain.handle('pegolotti:confirmConnectorCartChecked', (event, input: unknown) =>
    change(event, input, 'confirm-cart')
  )
}
