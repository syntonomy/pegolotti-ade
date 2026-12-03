import { app } from 'electron'
import { join } from 'node:path'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiLogs, resumePegolottiIncidentTasks } from './pegolotti-incident-dispatch'

let active:
  | {
      profileId: string
      profile: NonNullable<typeof state.activeOrcaProfile>
      store: PegolottiLogStore
      observation?: { runtime: OrcaRuntimeService; unsubscribe: () => void }
    }
  | undefined

export function observeMaintenanceTasks(runtime: OrcaRuntimeService, profileId: string): void {
  const current = active
  if (current?.profileId !== profileId || current.observation?.runtime === runtime) {
    return
  }
  current.observation?.unsubscribe()
  current.observation = undefined
  const db = runtime.getExistingOrchestrationDb()
  if (!db) {
    return
  }
  let queued = false
  const unsubscribe = db.crewChanges.subscribe((facets) => {
    if (queued || !facets.has('topology')) {
      return
    }
    queued = true
    queueMicrotask(() => {
      queued = false
      if (active === current && state.runtime === runtime) {
        publishPegolottiLogs(profileId)
      }
    })
  })
  current.observation = { runtime, unsubscribe }
}

export function disposePegolottiProfileLogs(): void {
  const previous = active
  active = undefined
  previous?.observation?.unsubscribe()
  previous?.store.dispose()
}

export function currentPegolottiLogs(): PegolottiLogStore {
  const profile = state.activeOrcaProfile
  const profileId = profile?.profile.id
  if (!profileId) {
    throw new Error('Le profil local est en cours de démarrage.')
  }
  if (active?.profileId !== profileId || active.profile !== profile) {
    disposePegolottiProfileLogs()
    const commit =
      typeof ORCA_BUILD_COMMIT === 'string' && /^[a-f0-9]{7,40}$/i.test(ORCA_BUILD_COMMIT)
        ? ORCA_BUILD_COMMIT.slice(0, 12)
        : null
    const build = [app.getVersion(), commit].filter(Boolean).join('+')
    const store = new PegolottiLogStore(
      join(getOrcaProfileDirectory(profileId), 'pegolotti-ade'),
      build,
      (log) => {
        publishPegolottiLogs(profileId)
        if (log.category === 'incident' && state.activeOrcaProfile === profile) {
          resumePegolottiIncidentTasks(profileId, store)
        }
      },
      () => {
        if (state.activeOrcaProfile !== profile) {
          throw new Error('Le profil du journal Pegolotti a changé.')
        }
      }
    )
    active = { profileId, profile, store }
  }
  return active.store
}
