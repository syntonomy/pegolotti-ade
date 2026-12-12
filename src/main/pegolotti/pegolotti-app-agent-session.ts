import type { Bot } from '../../shared/bot-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { isPegolottiAssistantBot } from '../../shared/bots/pegolotti-assistant-permissions'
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
