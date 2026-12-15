import type { Bot } from '../../shared/bot-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { isPegolottiAssistantBot } from '../../shared/bots/pegolotti-assistant-permissions'
import type { AgentSessionToolLimits } from '../runtime/agent-session/launch/agent-session-tool-limits'
import { resolveStructuredWorkerIdentityForSession } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { isPegolottiConnectorAuthoringFolder } from './connector-native-workspace'
import { readConnectorWorkerRequest } from './connector-worker-request'
import { folderWorkspacePath } from './connector-worker-placement'

/** The app's own Pegolotti agents: its assistants, and the connector coordinator with its workers.
 *  An owner's ordinary coding chat is none of them, so it may still build and deliver Pegolotti. */
export function pegolottiAppAgentSession(
  bots: () => readonly Bot[]
): (record: AgentSessionRecord, launchDirectory: string) => Promise<boolean> {
  return async (record, launchDirectory) =>
    isPegolottiAssistantBot(botOfHomeWorkspace(bots(), record.location.workspaceId)) ||
    isPegolottiConnectorAuthoringFolder(launchDirectory)
}

/** Connector sessions are woken by Orca mail, so none waits on hidden subagents. Workers of an
 *  app-created connector request act only through ADE's native tools, so they get no shell; the
 *  coordinator and workers of its own tasks keep theirs for the CLI. */
export function pegolottiConnectorToolLimits(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
): (
  record: Pick<AgentSessionRecord, 'sessionId'>,
  launchDirectory: string
) => Promise<AgentSessionToolLimits | null> {
  return async (record, launchDirectory) => {
    if (!(await isPegolottiConnectorAuthoringFolder(launchDirectory))) {
      return null
    }
    const identity = resolveStructuredWorkerIdentityForSession(
      record.sessionId,
      runtime.getOrchestrationDb()
    )
    return {
      shell: identity !== null && readConnectorWorkerRequest(runtime, identity, true) !== undefined,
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
  const folderPath = folderWorkspacePath(runtime, record.location.workspaceId)
  const limits = folderPath ? await pegolottiConnectorToolLimits(runtime)(record, folderPath) : null
  return limits?.shell === true
}

/** Assistants keep the shell their tools run through, but no hidden subagent forking their context. */
export function pegolottiAgentToolLimits(
  bots: () => readonly Bot[],
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
): (record: AgentSessionRecord, launchDirectory: string) => Promise<AgentSessionToolLimits | null> {
  const connector = pegolottiConnectorToolLimits(runtime)
  return async (record, launchDirectory) =>
    isPegolottiAssistantBot(botOfHomeWorkspace(bots(), record.location.workspaceId))
      ? { shell: false, subagents: true }
      : connector(record, launchDirectory)
}

/** The structured host's launch hooks for the app's own Pegolotti agents. */
export function pegolottiLaunchDeps(
  bots: () => readonly Bot[],
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
) {
  return {
    isPegolottiAppAgentSession: pegolottiAppAgentSession(bots),
    sessionToolLimits: pegolottiAgentToolLimits(bots, runtime)
  }
}
