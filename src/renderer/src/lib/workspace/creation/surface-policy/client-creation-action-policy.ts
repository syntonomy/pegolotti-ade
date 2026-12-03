import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import '../../../../../../shared/remote-runtime/protocol/protocol-version'
import { BROWSER_SCREENCAST_RUNTIME_CAPABILITY } from '../../../../../../shared/browser/runtime/browser-runtime-capabilities'
import { isPairedWebClientWindow } from '../../../../app-shell/chrome/desktop-window-chrome'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '../../ownership/worktree-runtime-owner'
import { expectsBrowserClientHosting } from '../../../../../../shared/browser/client-hosting/browser-client-hosting-eligibility'
import { getOrcadSshDeployment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { AppState } from '@/store/types'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { getConnectionIdFromState } from '../../ownership/connection-owner-resolution'
import { localInteractiveTerminalAvailable } from '../../../../../../shared/terminal/runtime-policy/local-interactive-terminal'
import {
  MAC_APP_STORE_TERMINAL_UNAVAILABLE_MESSAGE,
  TERMINAL_PTY_DEGRADATION_CAPABILITY
} from '../../../../../../shared/remote-runtime/protocol/runtime-capability-degradation'

export const MANAGED_BROWSER_UNAVAILABLE_MESSAGE =
  "Managed browser tabs are unavailable because this web client's paired runtime does not support browser streaming."
export const RUNTIME_BROWSER_UNAVAILABLE_MESSAGE =
  'Managed browser tabs are unavailable because the paired runtime does not support browser streaming.'
export const FLOATING_BROWSER_UNAVAILABLE_MESSAGE =
  'Managed browser tabs are unavailable in the web client floating workspace.'
export const LOCAL_BROWSER_UNAVAILABLE_MESSAGE =
  'Managed browser tabs in the web client must be created by a capable paired runtime.'
export const MOBILE_EMULATOR_UNAVAILABLE_MESSAGE =
  'Mobile Emulator is unavailable in the web client.'

export type ClientCreationAction = 'managed-browser' | 'mobile-emulator' | 'terminal'
export type ClientCreationActionProvider = 'local-client' | 'paired-runtime'

export type ClientCreationActionAvailability =
  | { state: 'enabled'; provider: ClientCreationActionProvider }
  | { state: 'hidden'; reason: string }

export type ClientCreationActionPolicy = Record<
  ClientCreationAction,
  ClientCreationActionAvailability
>

export function resolveClientCreationActionPolicy(args: {
  surface: 'electron' | 'paired-web'
  runtimeStatus:
    | (Pick<RuntimeStatus, 'capabilities' | 'hostPlatform'> &
        Partial<Pick<RuntimeStatus, 'degradations'>>)
    | null
  localExecution?: boolean
  floatingWorkspace?: boolean
  /** The runtime places its pages on this desktop (see runtimeHostsPagesOnThisDesktop). */
  runtimeHostsPagesOnThisDesktop?: boolean
}): ClientCreationActionPolicy {
  const browserStreamingAvailable = args.runtimeStatus?.capabilities?.includes(
    BROWSER_SCREENCAST_RUNTIME_CAPABILITY
  )
  const terminalDegradation = args.runtimeStatus?.degradations?.find(
    (entry) => entry.capability === TERMINAL_PTY_DEGRADATION_CAPABILITY
  )
  const terminal: ClientCreationActionAvailability = terminalDegradation
    ? { state: 'hidden', reason: terminalDegradation.message }
    : args.localExecution === true && !localInteractiveTerminalAvailable
      ? { state: 'hidden', reason: MAC_APP_STORE_TERMINAL_UNAVAILABLE_MESSAGE }
      : {
          state: 'enabled',
          provider: args.localExecution === true ? 'local-client' : 'paired-runtime'
        }

  if (args.surface === 'electron') {
    return {
      terminal,
      'managed-browser': {
        state: 'enabled',
        provider:
          browserStreamingAvailable || args.runtimeHostsPagesOnThisDesktop
            ? 'paired-runtime'
            : 'local-client'
      },
      'mobile-emulator': { state: 'enabled', provider: 'local-client' }
    }
  }

  return {
    terminal,
    'managed-browser': args.floatingWorkspace
      ? { state: 'hidden', reason: FLOATING_BROWSER_UNAVAILABLE_MESSAGE }
      : browserStreamingAvailable
        ? { state: 'enabled', provider: 'paired-runtime' }
        : { state: 'hidden', reason: MANAGED_BROWSER_UNAVAILABLE_MESSAGE },
    // The web preload cannot stream emulator frames, even when the host can run emulator tasks.
    'mobile-emulator': { state: 'hidden', reason: MOBILE_EMULATOR_UNAVAILABLE_MESSAGE }
  }
}

export function getClientCreationActionPolicy(
  state: AppState,
  worktreeId: string | null
): ClientCreationActionPolicy {
  return worktreeId
    ? getWorkspaceClientCreationActionPolicy(state, worktreeId)
    : creationPolicyForRuntime(
        state,
        state.settings?.activeRuntimeEnvironmentId?.trim() ?? null,
        false
      )
}

export function getWorkspaceClientCreationActionPolicy(
  state: AppState,
  worktreeId: string
): ClientCreationActionPolicy {
  const floatingWorkspace = worktreeId === FLOATING_TERMINAL_WORKTREE_ID
  return creationPolicyForRuntime(
    state,
    floatingWorkspace ? null : runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId),
    floatingWorkspace,
    getConnectionIdFromState(state, worktreeId)
  )
}

function creationPolicyForRuntime(
  state: AppState,
  runtimeEnvironmentId: string | null,
  floatingWorkspace: boolean,
  connectionId: string | null | undefined = null
): ClientCreationActionPolicy {
  const runtimeStatus = runtimeEnvironmentId
    ? (state.runtimeStatusByEnvironmentId?.get(runtimeEnvironmentId)?.status ?? null)
    : null

  return resolveClientCreationActionPolicy({
    surface: isPairedWebClientWindow() ? 'paired-web' : 'electron',
    runtimeStatus,
    localExecution:
      !isPairedWebClientWindow() && runtimeEnvironmentId === null && connectionId === null,
    floatingWorkspace,
    runtimeHostsPagesOnThisDesktop:
      runtimeEnvironmentId !== null && runtimeHostsPagesOnThisDesktop(state, runtimeEnvironmentId)
  })
}

export type RuntimeBrowserHostingState = {
  runtimeStatusByEnvironmentId?: ReadonlyMap<
    string,
    { status: Pick<RuntimeStatus, 'capabilities' | 'deviceScope'> | null }
  >
  runtimeEnvironments?: readonly Pick<PublicKnownRuntimeEnvironment, 'id' | 'orcadDeployment'>[]
  settings?: Pick<GlobalSettings, 'browserClientHostedRemoteEnabled'> | null
}

/** Host orcad browser pages on this desktop through runtime tunnels; managed SSH deployments retain the SSH browser route. */
export function runtimeHostsPagesOnThisDesktop(
  state: RuntimeBrowserHostingState,
  runtimeEnvironmentId: string
): boolean {
  if (isPairedWebClientWindow()) {
    return false
  }
  const environment = state.runtimeEnvironments?.find((entry) => entry.id === runtimeEnvironmentId)
  if (environment && getOrcadSshDeployment(environment)) {
    return false
  }
  const status = state.runtimeStatusByEnvironmentId?.get(runtimeEnvironmentId)?.status
  return expectsBrowserClientHosting({
    enabled: state.settings?.browserClientHostedRemoteEnabled !== false,
    preference: undefined,
    deviceScope: status?.deviceScope,
    capabilities: status?.capabilities
  })
}

export function assertClientCreationActionAvailable(
  state: AppState,
  worktreeId: string | null,
  action: ClientCreationAction
): void {
  const availability = getClientCreationActionPolicy(state, worktreeId)[action]
  if (availability.state !== 'enabled') {
    throw new Error(availability.reason)
  }
}

export function assertRuntimeManagedBrowserCreationAvailable(
  state: RuntimeBrowserHostingState,
  runtimeEnvironmentId: string
): void {
  const capabilities =
    state.runtimeStatusByEnvironmentId?.get(runtimeEnvironmentId)?.status?.capabilities
  if (
    !capabilities?.includes(BROWSER_SCREENCAST_RUNTIME_CAPABILITY) &&
    !runtimeHostsPagesOnThisDesktop(state, runtimeEnvironmentId)
  ) {
    throw new Error(RUNTIME_BROWSER_UNAVAILABLE_MESSAGE)
  }
}

export function assertManagedBrowserMaterializationAllowed(
  state: AppState,
  browserRuntimeEnvironmentId: string | null | undefined
): void {
  if (!isPairedWebClientWindow()) {
    return
  }
  const runtimeEnvironmentId = browserRuntimeEnvironmentId?.trim()
  if (!runtimeEnvironmentId) {
    throw new Error(LOCAL_BROWSER_UNAVAILABLE_MESSAGE)
  }
  assertRuntimeManagedBrowserCreationAvailable(state, runtimeEnvironmentId)
}
