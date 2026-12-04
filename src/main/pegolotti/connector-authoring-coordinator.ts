import { requireStructuredHost } from '../bots/bot-chat-session'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'
import { pegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createBackgroundStructuredAgentSession } from '../runtime/rpc/methods/structured-agent-session-create-background'
import {
  reservePegolottiConnectorSession,
  savePegolottiConnectorCoordinator
} from './database-worker/connector-storage-client'
import { preparePegolottiConnectorNativeWorkspace } from './connector-native-workspace'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import {
  provisionPegolottiMaintenanceCoordinator,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'

const pending = new WeakMap<
  OrcaRuntimeService,
  Map<string, Promise<PegolottiMaintenanceCoordinator>>
>()

export class PegolottiConnectorPreparationError extends Error {
  readonly code: string | undefined
  constructor(
    readonly stage: 'registration' | 'workspace' | 'session' | 'coordination',
    error: unknown
  ) {
    super('La préparation native de l’Agent Connecteurs a échoué.')
    this.code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string' &&
      /^[a-zA-Z0-9_]{1,64}$/.test(error.code)
        ? error.code
        : undefined
  }
}

async function prepareCoordinator(
  runtime: OrcaRuntimeService,
  profileId: string,
  profileDirectory: string,
  assertCurrent: () => void
): Promise<PegolottiMaintenanceCoordinator> {
  let stage: PegolottiConnectorPreparationError['stage'] = 'registration'
  try {
    assertCurrent()
    const sessionId = await withPegolottiDatabaseAuthority(assertCurrent, () =>
      reservePegolottiConnectorSession(profileDirectory, 'native')
    )
    stage = 'workspace'
    const workspaceId = await preparePegolottiConnectorNativeWorkspace(
      runtime,
      profileDirectory,
      profileId,
      assertCurrent
    )
    stage = 'session'
    const host = await requireStructuredHost(runtime)
    assertCurrent()
    if (!host.deps.store.getConversation(sessionId)) {
      const created = await createBackgroundStructuredAgentSession({
        runtime,
        ensureHost: () => {
          assertCurrent()
          return Promise.resolve(host)
        },
        caller: { callerKey: `pegolotti-connector-authoring:${sessionId}` },
        envelope: {
          sessionId,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: null,
          payloadFingerprint: ''
        },
        worktree: `id:${workspaceId}`,
        agent: 'codex',
        options: { [AGENT_CHAT_PERMISSION_MODE_OPTION_ID]: pegolottiAssistantPermissionMode },
        atRest: true,
        activate: false
      })
      if (!created.ok && !host.deps.store.getConversation(sessionId)) {
        throw new Error('Le démarrage de la conversation Codex doit être vérifié.')
      }
    }
    assertCurrent()
    stage = 'coordination'
    const coordinator = await provisionPegolottiMaintenanceCoordinator(
      runtime,
      { sessionId, workspaceId, connectorMode: 'native' },
      assertCurrent
    )
    assertCurrent()
    await withPegolottiDatabaseAuthority(assertCurrent, () =>
      savePegolottiConnectorCoordinator(profileDirectory, coordinator)
    )
    return coordinator
  } catch (error) {
    throw new PegolottiConnectorPreparationError(stage, error)
  }
}

export async function preparePegolottiConnectorCoordinator(
  runtime: OrcaRuntimeService,
  profileId: string,
  profileDirectory: string,
  assertCurrent: () => void
): Promise<PegolottiMaintenanceCoordinator> {
  assertCurrent()
  let states = pending.get(runtime)
  if (!states) {
    states = new Map()
    pending.set(runtime, states)
  }
  const active = states.get(profileId)
  if (active) {
    return active
  }
  const preparation = prepareCoordinator(runtime, profileId, profileDirectory, assertCurrent)
  states.set(profileId, preparation)
  void preparation.finally(() => states.delete(profileId)).catch(() => {})
  return preparation
}
