import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DeveloperPermissionId,
  DeveloperPermissionState
} from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'

export const pegolottiSystemPermissionOrder = [
  'microphone',
  'camera',
  'screen',
  'accessibility',
  'local-network',
  'automation',
  'full-disk-access'
] as const satisfies readonly DeveloperPermissionId[]

export type PegolottiSystemAccessProgress = {
  busy: boolean
  reviewed: boolean
  limited: boolean
}

type PermissionStep = {
  id: DeveloperPermissionId
  index: number
  phase: 'requesting' | 'waiting' | 'failed'
  openedSettings: boolean
}
type PermissionRun = { next: number }
type AccessView = {
  states: DeveloperPermissionState[]
  step: PermissionStep | null
  pending: boolean
  failed: boolean
  attempted: boolean
  reviewed: boolean
  running: boolean
  limitedChoice: boolean
}

function settled(states: DeveloperPermissionState[], id: DeveloperPermissionId): boolean {
  const status = states.find((state) => state.id === id)?.status
  return status === 'granted' || status === 'ready' || status === 'unsupported'
}

function hasLimitedAccess(view: AccessView): boolean {
  return (
    view.failed ||
    view.limitedChoice ||
    view.states.some(
      ({ id, status }) =>
        pegolottiSystemPermissionOrder.some((permission) => permission === id) &&
        (status === 'denied' || status === 'restricted')
    )
  )
}

const initialAccessView: AccessView = {
  states: [],
  step: null,
  pending: false,
  failed: false,
  attempted: false,
  reviewed: false,
  running: false,
  limitedChoice: false
}

export function usePegolottiSystemAccess(
  onProgress: (progress: PegolottiSystemAccessProgress) => void
) {
  const current = useRef(false)
  const revision = useRef(0)
  const run = useRef<PermissionRun | null>(null)
  const nativePending = useRef(false)
  const state = useRef<AccessView>(initialAccessView)
  const [view, setView] = useState(initialAccessView)
  const publish = useCallback(
    (update: Partial<AccessView>) => {
      if (!current.current) {
        return
      }
      state.current = { ...state.current, ...update, running: run.current !== null }
      setView(state.current)
      onProgress({
        busy: nativePending.current || run.current !== null,
        reviewed: state.current.reviewed,
        limited: hasLimitedAccess(state.current)
      })
    },
    [onProgress]
  )
  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const states = await window.api.developerPermissions.getStatus()
      if (current.current && request === revision.current) {
        publish({
          states,
          failed: false,
          ...(pegolottiSystemPermissionOrder.every((id) => settled(states, id)) && {
            reviewed: true,
            limitedChoice: false
          })
        })
      }
      return states
    } catch (error) {
      if (request === revision.current) {
        publish({ failed: true, reviewed: false })
      }
      throw error
    }
  }, [publish])

  const advance = useCallback(
    async (active: PermissionRun): Promise<void> => {
      if (nativePending.current || run.current !== active) {
        return
      }
      nativePending.current = true
      publish({ pending: true, failed: false })
      try {
        while (current.current && run.current === active) {
          const states = await refresh()
          if (!current.current || run.current !== active) {
            return
          }
          const index = active.next
          const id = pegolottiSystemPermissionOrder[index]
          if (!id) {
            run.current = null
            publish({ step: null, reviewed: true })
            return
          }
          if (settled(states, id)) {
            active.next++
            continue
          }
          publish({
            step: { id, index, phase: 'requesting', openedSettings: false },
            attempted: true
          })
          const result = await window.api.developerPermissions.request({ id })
          if (!current.current || run.current !== active) {
            return
          }
          active.next++
          const latest = await refresh()
          if (!current.current || run.current !== active) {
            return
          }
          if (result.status === 'granted' || settled(latest, id)) {
            continue
          }
          publish({
            step: { id, index, phase: 'waiting', openedSettings: result.openedSystemSettings }
          })
          return
        }
      } catch {
        const step = state.current.step
        if (current.current && run.current === active) {
          if (step) {
            active.next = step.index
          }
          publish({ failed: true, ...(step && { step: { ...step, phase: 'failed' } }) })
        }
      } finally {
        nativePending.current = false
        publish({ pending: false })
      }
    },
    [publish, refresh]
  )

  async function checkAndContinue(): Promise<void> {
    const active = run.current
    if (!active || nativePending.current) {
      return
    }
    await advance(active)
  }
  async function start(): Promise<void> {
    if (nativePending.current || run.current) {
      return
    }
    const active = { next: 0 }
    run.current = active
    publish({ reviewed: false, limitedChoice: false })
    await advance(active)
  }
  async function retry(): Promise<void> {
    const active = run.current
    if (!active || nativePending.current) {
      return
    }
    if (state.current.step) {
      active.next = state.current.step.index
    }
    await advance(active)
  }
  function stop(): void {
    run.current = null
    publish({ step: null })
  }
  function continueLimited(): void {
    if (
      nativePending.current ||
      run.current ||
      (!state.current.attempted && !state.current.failed)
    ) {
      return
    }
    publish({ reviewed: true, limitedChoice: true })
  }

  useEffect(() => {
    current.current = true
    void refresh().catch(() => undefined)
    const onFocus = async () => {
      try {
        const states = await refresh()
        const active = run.current
        const step = state.current.step
        if (current.current && active && step?.phase === 'waiting' && settled(states, step.id)) {
          await advance(active)
        }
      } catch {
        /* The current step exposes retry after a failed status check. */
      }
    }
    window.addEventListener('focus', onFocus)
    return () => {
      current.current = false
      run.current = null
      window.removeEventListener('focus', onFocus)
    }
  }, [advance, refresh])

  return {
    ...view,
    limited: hasLimitedAccess(view),
    start,
    retry,
    stop,
    continueLimited,
    checkAndContinue,
    refresh
  }
}
