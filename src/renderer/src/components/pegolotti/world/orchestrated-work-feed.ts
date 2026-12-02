import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store'
import {
  samePegolottiOrchestratedWork,
  type PegolottiOrchestratedWork,
  type PegolottiOrchestratedWorkTarget,
  type PegolottiOrchestratedWorkUpdate
} from '../../../../../shared/pegolotti-orchestrated-work'
import { shareProfileActivityFeed } from './profile-activity-feed'

export const subscribeToPegolottiOrchestratedWork = shareProfileActivityFeed<
  NonNullable<PegolottiOrchestratedWorkUpdate['activity']>
>(() => {
  const api = window.api?.pegolotti
  const profileId = useAppStore.getState().activeOrcaProfileId
  if (typeof api?.orchestratedWork !== 'function' || !profileId) {
    return undefined
  }
  let generation = 0
  let coordinatorIds = new Set<string>()
  let chatIds = new Set<string>()
  const current = () => {
    const state = useAppStore.getState()
    return !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
  }
  const read = async (): Promise<PegolottiOrchestratedWorkUpdate> => {
    const request = ++generation
    const update = await api.orchestratedWork()
    if (request !== generation || update.profileId !== profileId || !current()) {
      throw new Error('La coordination du profil a changé.')
    }
    coordinatorIds = new Set(update.activity?.coordinatorSessionIds)
    chatIds = new Set(
      update.activity?.work.flatMap((work) =>
        work.conversation ? [work.conversation.sessionId] : []
      )
    )
    return update
  }
  return {
    read,
    subscribe: (callback) => {
      const refresh = () => {
        if (current()) {
          void read().then(callback, () => {})
        }
      }
      const stopLogs = api.onLogsChange(refresh)
      const stopNotices = window.api.runtime?.onOrchestrationSessionWorkersChanged?.(
        ({ sessionId }) => {
          if (coordinatorIds.size === 0 || coordinatorIds.has(sessionId)) {
            refresh()
          }
        }
      )
      const sessions = getStructuredAgentSessionStatusFeed({ kind: 'local' })
      const deactivate = sessions.activate()
      const stopSessions = sessions.subscribe((changedIds) => {
        if (chatIds.size > 0 && (!changedIds || [...chatIds].some((id) => changedIds.has(id)))) {
          refresh()
        }
      })
      return () => {
        generation++
        stopLogs()
        stopNotices?.()
        stopSessions()
        deactivate()
      }
    }
  }
})
import { useEffect, useState } from 'react'

export function useFocusedPegolottiIncident(target?: PegolottiOrchestratedWorkTarget) {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [loaded, setLoaded] = useState<{
    target: PegolottiOrchestratedWorkTarget
    entry: PegolottiOrchestratedWork | null
  }>()
  useEffect(() => {
    if (!target || profileId !== target.profileId) {
      return
    }
    return subscribeToPegolottiOrchestratedWork(profileId, (activity) => {
      const entry = activity?.work.find((work) => samePegolottiOrchestratedWork(work, target))
      setLoaded({ target, entry: entry ?? null })
    })
  }, [profileId, target])
  if (
    !target ||
    profileId !== target.profileId ||
    !loaded ||
    !samePegolottiOrchestratedWork(loaded.target, target)
  ) {
    return undefined
  }
  return loaded.entry?.task.kind === 'incident' ? loaded.entry.task.log : null
}
