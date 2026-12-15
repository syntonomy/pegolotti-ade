import type { PegolottiAiSharingScope } from '../../shared/pegolotti-ai-sharing'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  readPegolottiAiSharingStatus,
  type PegolottiAiSharingPolicySettings
} from './ai-sharing-authorization'
import { readPegolottiConnectorCoordinator } from './database-worker/connector-storage-client'
import { preparePegolottiConnectorNativeWorkspace } from './connector-native-workspace'
import type { PegolottiMaintenanceCoordinator } from './maintenance-coordinator'

export async function preparePegolottiConnectorSharingScope(
  runtime: Parameters<typeof preparePegolottiConnectorNativeWorkspace>[0],
  profileId: string,
  profileDirectory: string,
  assertCurrent: () => void,
  coordinator?: PegolottiMaintenanceCoordinator
): Promise<PegolottiAiSharingScope> {
  const workspaceId =
    coordinator?.workspaceId ??
    (await preparePegolottiConnectorNativeWorkspace(
      runtime,
      profileDirectory,
      profileId,
      assertCurrent
    ))
  const registered = coordinator ?? (await readPegolottiConnectorCoordinator(profileDirectory))
  assertCurrent()
  return {
    profileId,
    agent: 'codex',
    workspaceId,
    ...(registered?.workspaceId === workspaceId && { sessionId: registered.sessionId })
  }
}

export async function readPegolottiConnectorSharingRequirement(
  runtime: OrcaRuntimeService,
  profileId: string,
  profileDirectory: string,
  getSettings: () => PegolottiAiSharingPolicySettings,
  assertCurrent: () => void,
  coordinator?: PegolottiMaintenanceCoordinator
): Promise<PegolottiAiSharingScope | null> {
  const scope = await preparePegolottiConnectorSharingScope(
    runtime,
    profileId,
    profileDirectory,
    assertCurrent,
    coordinator
  )
  const context = await runtime.pegolottiAiSharingContext(scope)
  const sharing = await readPegolottiAiSharingStatus(profileId, context, getSettings())
  assertCurrent()
  return sharing.allowed ? null : scope
}
