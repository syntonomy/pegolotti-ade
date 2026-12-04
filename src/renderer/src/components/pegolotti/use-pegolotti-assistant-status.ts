import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import type {
  PegolottiAiSharingScope,
  PegolottiAiSharingStatus
} from '../../../../shared/pegolotti-ai-sharing'
import type { PegolottiCodexReadiness } from '../../../../shared/pegolotti-codex-readiness'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'

export function pegolottiAssistantScopeKey(scope: PegolottiAiSharingScope | null): string {
  return JSON.stringify(
    scope && [scope.profileId, scope.agent, scope.hostId, scope.sessionId, scope.workspaceId]
  )
}

export function usePegolottiAssistantStatus(scope: PegolottiAiSharingScope | null) {
  const settings = useAppStore((state) => state.settings)
  const settingsOpen = useAppStore((state) => state.activeView === 'settings')
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const [revision, setRevision] = useState(0)
  const scopeKey = pegolottiAssistantScopeKey(scope)
  const request = useMemo(
    () => ({ scopeKey, settings, settingsOpen, switching, revision }),
    [scopeKey, settings, settingsOpen, switching, revision]
  )
  const currentRequest = useRef<typeof request | null>(null)
  const [response, setResponse] = useState<{
    request: typeof request
    status: PegolottiAiSharingStatus | null
    readiness: PegolottiCodexReadiness | null
    failed: boolean
  } | null>(null)
  const [mutation, setMutation] = useState<{
    request: typeof request
    saving: boolean
    failed: boolean
  } | null>(null)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const profileId = scope?.profileId
  const agent = scope?.agent
  const hostId = scope?.hostId
  const sessionId = scope?.sessionId
  const workspaceId = scope?.workspaceId
  const localCodex =
    agent === 'codex' && (hostId ?? LOCAL_EXECUTION_HOST_ID) === LOCAL_EXECUTION_HOST_ID

  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  useEffect(() => {
    currentRequest.current = request
    const api = window.api.pegolotti
    if (!profileId || !agent || settingsOpen || switching || !api) {
      return () => {
        currentRequest.current = null
      }
    }
    let active = true
    void Promise.allSettled([
      api.aiSharing.read({ profileId, agent, hostId, sessionId, workspaceId }),
      localCodex ? api.codexReadiness() : Promise.resolve(null)
    ]).then(([sharing, readiness]) => {
      const state = useAppStore.getState()
      if (!active || state.activeOrcaProfileId !== profileId || state.orcaProfileSwitching) {
        return
      }
      setResponse({
        request,
        status:
          sharing.status === 'fulfilled' && sharing.value.profileId === profileId
            ? sharing.value
            : null,
        readiness:
          readiness.status === 'fulfilled' && readiness.value?.profileId === profileId
            ? readiness.value
            : null,
        failed:
          sharing.status === 'rejected' ||
          (sharing.status === 'fulfilled' && sharing.value.profileId !== profileId)
      })
    })
    return () => {
      active = false
      currentRequest.current = null
    }
  }, [
    request,
    profileId,
    agent,
    hostId,
    sessionId,
    workspaceId,
    localCodex,
    settingsOpen,
    switching
  ])

  const snapshot = response?.request === request ? response : null
  const status = snapshot?.status ?? null
  const saving = mutation?.request === request && mutation.saving
  const failed = snapshot?.failed === true
  const decisionFailed = mutation?.request === request && mutation.failed

  async function decide(allowed: boolean): Promise<boolean> {
    const destinationKey = status?.destinationKey
    const api = window.api.pegolotti?.aiSharing
    if (!scope || !destinationKey || !api || saving || currentRequest.current !== request) {
      return false
    }
    setMutation({ request, saving: true, failed: false })
    return finishPegolottiAction(
      async () => {
        try {
          const result = await api.set({ ...scope, destinationKey, allowed })
          const state = useAppStore.getState()
          if (
            currentRequest.current !== request ||
            state.activeOrcaProfileId !== scope.profileId ||
            state.orcaProfileSwitching
          ) {
            return false
          }
          setResponse({
            request,
            status: result,
            readiness: snapshot?.readiness ?? null,
            failed: false
          })
          return result.allowed === allowed
        } catch {
          if (currentRequest.current === request) {
            setMutation({ request, saving: false, failed: true })
          }
          return false
        }
      },
      () => {
        setMutation((previous) =>
          previous?.request === request ? { ...previous, saving: false } : previous
        )
      }
    )
  }

  return {
    scope,
    scopeKey,
    status,
    readiness: snapshot?.readiness ?? null,
    checking: scope !== null && snapshot === null,
    localCodex,
    saving,
    failed,
    decisionFailed,
    refresh,
    decide
  }
}

export type PegolottiAssistantStatus = ReturnType<typeof usePegolottiAssistantStatus>
