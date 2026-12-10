import { randomUUID } from 'node:crypto'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import { pegolottiAiSharingLaunchSettingsFingerprint } from '../../shared/pegolotti-ai-sharing'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import {
  requireMaintenanceChat,
  type PegolottiMaintenanceCoordinator
} from '../pegolotti/maintenance-coordinator'
import { pegolottiConnectorDirectoryForProfile } from './pegolotti-connector-activation'
import { mainProcessState as state } from './main-process-state'

export async function sendConnectorPostImportReview(
  runtime: OrcaRuntimeService,
  profileId: string,
  coordinator: PegolottiMaintenanceCoordinator,
  dispatchId: string,
  requestId: string,
  body: string,
  assertCurrent: () => void
): Promise<void> {
  const settings = state.store
  const fingerprint = () =>
    settings &&
    JSON.stringify([
      pegolottiAiSharingLaunchSettingsFingerprint(settings.getSettings()),
      settings.getSettings().pegolottiAiSharingConsents
    ])
  const authorized = fingerprint()
  const guard = () => {
    assertCurrent()
    if (
      !settings?.isPegolottiDesktopProfile() ||
      state.store !== settings ||
      fingerprint() !== authorized
    ) {
      throw new Error('connector-post-import-ai-authority-changed')
    }
  }
  guard()
  const required = await readPegolottiConnectorSharingRequirement(
    runtime,
    profileId,
    pegolottiConnectorDirectoryForProfile(profileId),
    () => settings!.getSettings(),
    guard,
    coordinator
  )
  guard()
  if (required) {
    throw new Error('connector-post-import-ai-configuration-required')
  }
  const caller = await requireMaintenanceChat(runtime, coordinator)
  const [{ RpcDispatcher }, { ORCHESTRATION_SEND_METHODS }] = await Promise.all([
    import('../runtime/rpc/dispatcher'),
    import('../runtime/rpc/methods/orchestration/messaging/send-methods')
  ])
  const response = await new RpcDispatcher({
    runtime,
    methods: ORCHESTRATION_SEND_METHODS
  }).dispatch(
    {
      id: randomUUID(),
      authToken: '',
      method: 'orchestration.send',
      orchestrationRequestId: requestId,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationCompatibilityEvidence: { agentSessionId: caller.sessionId },
      params: {
        from: caller.address,
        run: coordinator.runId,
        to: `dispatch:${dispatchId}`,
        type: 'status',
        subject: 'Vérifier l’import fournisseur terminé',
        body
      }
    },
    {
      beforeInvoke: (admitted) => {
        guard()
        if (!admitted || admitted.kind === 'peer' || admitted.sessionId !== coordinator.sessionId) {
          throw new Error('connector-post-import-owner-changed')
        }
      }
    }
  )
  if (!response.ok) {
    throw new Error('connector-post-import-follow-up-unavailable')
  }
}
