import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeveloperPermissionId } from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'

import {
  pegolottiSystemPermissionOrder,
  type PegolottiSystemAccessReview
} from '../../../../shared/pegolotti-system-access'

import {
  initialAccessView,
  settled,
  hasLimitedAccess,
  canConfirmExistingSystemAccess,
  type PermissionRun,
  type AccessView
} from './pegolotti-system-access-progress'

export type PegolottiSystemAccessProgress = {
  busy: boolean
  reviewed: boolean
  limited: boolean
}

function systemAccessReviewApi() {
  const api = window.api.pegolotti?.aiSharing
  if (!api) {
    throw new Error('pegolotti_access_setup_unavailable')
  }
  return api
}

export function usePegolottiSystemAccess(
  profileId: string,
  onProgress: (progress: PegolottiSystemAccessProgress) => void
) {
  const current = useRef(false)
  const hydrated = useRef(false)
  const review = useRef<PegolottiSystemAccessReview | null>(null)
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
  const release = useCallback(() => {
    nativePending.current = false
    publish({ pending: false })
  }, [publish])
  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const [states, saved] = await Promise.all([
        window.api.developerPermissions.getStatus(),
        systemAccessReviewApi().readSystemAccessReview(profileId)
      ])
      if (current.current && request === revision.current) {
        review.current = saved
        const allSettled = pegolottiSystemPermissionOrder.every((id) => settled(states, id))
        const reviewed =
          allSettled ||
          saved?.limitedChoice === true ||
          pegolottiSystemPermissionOrder.every(
            (id) => settled(states, id) || Boolean(saved?.permissions[id]?.reviewedAt)
          )
        const next = pegolottiSystemPermissionOrder.findIndex(
          (id) => !settled(states, id) && !saved?.permissions[id]?.reviewedAt
        )
        const id = pegolottiSystemPermissionOrder[next]
        if (!hydrated.current && !reviewed && id && saved?.permissions[id]?.requestedAt) {
          run.current = { next: next + 1 }
          state.current = {
            ...state.current,
            step: { id, index: next, phase: 'waiting', openedSettings: false, resumed: true }
          }
        }
        hydrated.current = true
        publish({
          states,
          failed: false,
          reviewed,
          attempted: Boolean(saved),
          limitedChoice: !allSettled && saved?.limitedChoice === true
        })
      }
      return states
    } catch (error) {
      if (request === revision.current) {
        publish({ failed: true, reviewed: false })
      }
      throw error
    }
  }, [profileId, publish])

  const record = useCallback(
    async (phase: 'requested' | 'reviewed' | 'limited', permissionId?: DeveloperPermissionId) => {
      const saved = await systemAccessReviewApi().recordSystemAccessReview({
        profileId,
        permissionId,
        phase
      })
      if (current.current) {
        review.current = saved
      }
    },
    [profileId]
  )

  const advance = useCallback(
    async (active: PermissionRun, acknowledge = false): Promise<void> => {
      if (nativePending.current || run.current !== active) {
        return
      }
      nativePending.current = true
      publish({ pending: true, failed: false })
      await finishPegolottiAction(async () => {
        try {
          if (acknowledge && state.current.step) {
            await record('reviewed', state.current.step.id)
          }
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
            if (settled(states, id) || review.current?.permissions[id]?.reviewedAt) {
              active.next++
              continue
            }
            publish({
              step: { id, index, phase: 'requesting', openedSettings: false },
              attempted: true
            })
            await record('requested', id)
            if (!current.current || run.current !== active) {
              return
            }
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
              await record('reviewed', id)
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
        }
      }, release)
    },
    [publish, record, refresh, release]
  )

  async function checkAndContinue(): Promise<void> {
    const active = run.current
    if (!active || nativePending.current) {
      return
    }
    await advance(active, true)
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
  async function continueLimited(): Promise<void> {
    if (
      nativePending.current ||
      run.current ||
      (!state.current.attempted && !state.current.failed)
    ) {
      return
    }
    nativePending.current = true
    publish({ pending: true })
    await finishPegolottiAction(async () => {
      try {
        await record('limited')
        publish({ reviewed: true, limitedChoice: true })
      } catch {
        publish({ failed: true, reviewed: false })
      }
    }, release)
  }

  const canConfirmExisting = canConfirmExistingSystemAccess(view)

  async function confirmExisting(): Promise<void> {
    if (!canConfirmExisting || nativePending.current || run.current) {
      return
    }
    nativePending.current = true
    publish({ pending: true })
    await finishPegolottiAction(async () => {
      try {
        for (const id of pegolottiSystemPermissionOrder) {
          if (!current.current) {
            return
          }
          if (!settled(state.current.states, id)) {
            await record('reviewed', id)
          }
        }
        publish({ reviewed: true, limitedChoice: false })
      } catch {
        publish({ failed: true, reviewed: false })
      }
    }, release)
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
          await advance(active, true)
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
    canConfirmExisting,
    confirmExisting,
    checkAndContinue,
    refresh
  }
}
