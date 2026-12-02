import { DEFAULT_BOT_AVATAR_COLOR } from '../../../../../shared/bots/bot-avatar-color'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { pegolottiSupplierName } from '../../../../../shared/pegolotti'
import type {
  PegolottiOrchestratedRole,
  PegolottiOrchestratedWork
} from '../../../../../shared/pegolotti-orchestrated-work'
import { pegolottiLogLabels } from '../pegolotti-log-copy'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'
import { worldStationForRole } from './world-role-stations'

const roleNames: Record<PegolottiOrchestratedRole, string> = {
  connectors: 'Agent Connecteurs',
  developer: 'Agent Développeur'
}

export const orchestratedWorkLabels: Record<PegolottiOrchestratedWork['state'], string> = {
  working: 'En cours',
  waiting: 'En attente',
  blocked: 'Bloqué',
  'awaiting-answer': 'Attend une réponse',
  live: 'Session active',
  unverified: 'État à vérifier'
}

export type PegolottiWorldTaskBrowser = Pick<
  PegolottiOrchestratedWork,
  'profileId' | 'runId' | 'taskId' | 'dispatchId'
> &
  NonNullable<PegolottiOrchestratedWork['conversation']>

export function orchestratedWorkTitle(work: PegolottiOrchestratedWork): string {
  if (work.task.kind === 'connector-request') {
    return `Créer le connecteur de ${work.task.card.name}`
  }
  const { supplierId, code } = work.task.log
  const diagnosis = pegolottiLogLabels[code]
  return supplierId ? `${pegolottiSupplierName(supplierId)} · ${diagnosis}` : diagnosis
}

function worldOrchestratedActors(
  profileId: string,
  work: readonly PegolottiOrchestratedWork[]
): PegolottiWorldActor[] {
  const byRole = Map.groupBy(
    work.filter((entry) => entry.profileId === profileId),
    ({ role }) => role
  )
  return [...byRole].map(([role, roleWork]) => {
    const latest = roleWork.toSorted(
      (left, right) => (right.observedAt ?? 0) - (left.observedAt ?? 0)
    )
    const primary = latest.find((entry) => entry.state === 'working') ?? latest[0]
    const browserTasks = roleWork.filter(
      (entry) => entry.conversation && entry.state !== 'unverified'
    )
    const browserTask = browserTasks.length === 1 ? browserTasks[0] : undefined
    const taskBrowser = browserTask?.conversation && {
      profileId: browserTask.profileId,
      runId: browserTask.runId,
      taskId: browserTask.taskId,
      dispatchId: browserTask.dispatchId,
      ...browserTask.conversation
    }
    return {
      id: `${profileId}\u0000orchestration\u0000${role}`,
      profileId,
      hostId: LOCAL_EXECUTION_HOST_ID,
      name: roleNames[role],
      color: DEFAULT_BOT_AVATAR_COLOR,
      state:
        primary.state === 'working' ? 'busy' : primary.state === 'blocked' ? 'error' : 'waiting',
      action: orchestratedWorkTitle(primary),
      observedAt: primary.observedAt,
      activity: role === 'connectors' ? 'catalog' : 'calculation',
      taskBrowser,
      station: worldStationForRole(role),
      orchestratedWork: latest
    }
  })
}

export function mergeWorldOrchestratedActors(
  bots: readonly PegolottiWorldActor[],
  profileId: string,
  work: readonly PegolottiOrchestratedWork[]
): PegolottiWorldActor[] {
  const actors = [...bots]
  for (const worker of worldOrchestratedActors(profileId, work)) {
    const index = actors.findIndex(
      (bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID && bot.station?.role === worker.station?.role
    )
    const bot = actors[index]
    if (!bot) {
      actors.push(worker)
      continue
    }
    const activeChat = Boolean(bot.session && bot.state === 'busy')
    actors[index] = {
      ...bot,
      orchestratedWork: worker.orchestratedWork,
      taskBrowser: activeChat ? undefined : worker.taskBrowser,
      ...(!activeChat && {
        state: worker.state,
        action: worker.action,
        activity: worker.activity,
        observedAt: worker.observedAt
      })
    }
  }
  return actors
}
