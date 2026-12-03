import { requireStructuredHost } from '../bots/bot-chat-session'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createBackgroundStructuredAgentSession } from '../runtime/rpc/methods/structured-agent-session-create-background'
import {
  reservePegolottiConnectorSession,
  savePegolottiConnectorCoordinator
} from './database-worker/connector-storage-client'
import { preparePegolottiConnectorAuthoringSource } from './connector-authoring-source'
import {
  provisionPegolottiMaintenanceCoordinator,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'

const pending = new WeakMap<
  OrcaRuntimeService,
  Map<string, Promise<PegolottiMaintenanceCoordinator>>
>()

async function prepareCoordinator(
  runtime: OrcaRuntimeService,
  profileId: string,
  profileDirectory: string,
  assertCurrent: () => void
): Promise<PegolottiMaintenanceCoordinator> {
  assertCurrent()
  const sessionId = await reservePegolottiConnectorSession(profileDirectory)
  const { workspaceId, ...connectorSource } = await preparePegolottiConnectorAuthoringSource(
    runtime,
    profileDirectory,
    profileId,
    assertCurrent
  )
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
      atRest: true,
      activate: false
    })
    if (!created.ok && !host.deps.store.getConversation(sessionId)) {
      throw new Error('Le démarrage de la conversation Codex doit être vérifié.')
    }
  }
  assertCurrent()
  const coordinator = await provisionPegolottiMaintenanceCoordinator(
    runtime,
    { sessionId, workspaceId, connectorSource },
    assertCurrent
  )
  assertCurrent()
  await savePegolottiConnectorCoordinator(profileDirectory, coordinator)
  return coordinator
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
