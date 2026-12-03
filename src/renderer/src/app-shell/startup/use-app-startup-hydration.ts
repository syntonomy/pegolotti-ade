import { useEffect, useRef } from 'react'
import { installCodexDetachedPaneRestartExecutor } from '@/components/terminal-pane/account-restart/detached/codex-detached-pane-restart-scheduler'
import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'
import { startAppStartupHydration } from './app-startup-hydration'
import { useStartupActions } from './use-app-startup-actions'

/** Hydrate the session before unlocking saves; degraded startup protects persisted state. */
export function useAppStartupHydration(onOnboardingLoaded: (state: OnboardingState) => void): void {
  const actions = useStartupActions()
  // Publish only committed callbacks without restarting hydration.
  const onOnboardingLoadedRef = useRef(onOnboardingLoaded)
  useEffect(() => {
    onOnboardingLoadedRef.current = onOnboardingLoaded
  }, [onOnboardingLoaded])

  useEffect(() => installCodexDetachedPaneRestartExecutor(), [])
  useEffect(
    () => startAppStartupHydration(actions, (state) => onOnboardingLoadedRef.current(state)),
    [actions]
  )
}
