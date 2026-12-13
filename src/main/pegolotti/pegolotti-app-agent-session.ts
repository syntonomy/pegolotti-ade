import type { Bot } from '../../shared/bot-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { isPegolottiAssistantBot } from '../../shared/bots/pegolotti-assistant-permissions'
import type { AgentSessionToolLimits } from '../runtime/agent-session/launch/agent-session-tool-limits'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { resolveStructuredWorkerIdentityForSession } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { isPegolottiConnectorAuthoringFolder } from './connector-native-workspace'

/** The app's own Pegolotti agents: its assistants, and the connector coordinator with its workers.
 *  An owner's ordinary coding chat is none of them, so it may still build and deliver Pegolotti. */
export function pegolottiAppAgentSession(
  bots: () => readonly Bot[]
): (record: AgentSessionRecord, launchDirectory: string) => Promise<boolean> {
  return async (record, launchDirectory) =>
    isPegolottiAssistantBot(botOfHomeWorkspace(bots(), record.location.workspaceId)) ||
    isPegolottiConnectorAuthoringFolder(launchDirectory)
}

/** Connector sessions are woken by Orca mail, so none waits on hidden subagents; workers act only
 *  through ADE's native tools, so they get no shell. The coordinator keeps its shell for the CLI. */
export function pegolottiConnectorToolLimits(
  db: () => OrchestrationDb | null
): (
  record: Pick<AgentSessionRecord, 'sessionId'>,
  launchDirectory: string
) => Promise<AgentSessionToolLimits | null> {
  return async (record, launchDirectory) => {
    if (!(await isPegolottiConnectorAuthoringFolder(launchDirectory))) {
      return null
    }
    return {
      shell: resolveStructuredWorkerIdentityForSession(record.sessionId, db()) !== null,
      subagents: true
    }
  }
}

/** A worker of the connector folder: its tasks must name ADE's native tools, since it has no shell. */
export async function isPegolottiConnectorWorkerSession(
  runtime: Pick<OrcaRuntimeService, 'listFolderWorkspaces' | 'getOrchestrationDb'>,
  sessionId: string | null
): Promise<boolean> {
  const record = sessionId ? readAgentSessionRecordStore()?.getRecord(sessionId) : undefined
  if (record?.provider !== 'codex' || record.location.workspaceKind !== 'folder') {
    return false
  }
  const folder = runtime
    .listFolderWorkspaces()
    .find((entry) => folderWorkspaceKey(entry.id) === record.location.workspaceId)
  const limits =
    folder &&
    (await pegolottiConnectorToolLimits(() => runtime.getOrchestrationDb())(
      record,
      folder.folderPath
    ))
  return limits?.shell === true
}

/** The structured host's launch hooks for the app's own Pegolotti agents. */
export function pegolottiLaunchDeps(
  bots: () => readonly Bot[],
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
) {
  return {
    isPegolottiAppAgentSession: pegolottiAppAgentSession(bots),
    sessionToolLimits: pegolottiConnectorToolLimits(() => runtime.getOrchestrationDb())
  }
}
