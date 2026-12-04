import type { Bot } from '../../shared/bot-types'
import { usesPegolottiFullAccess } from '../../shared/bots/pegolotti-assistant-permissions'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { BotLookAroundStore } from './bot-look-around-store'

export function pegolottiManagedSessionPermission(
  bots: () => readonly Bot[],
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp'>
): (record: AgentSessionRecord) => 'full-access' | undefined {
  return (record) =>
    record.location.executionHostId === 'local' &&
    !record.location.wslDistro &&
    !lookAround.botOfLook(record.sessionId) &&
    !lookAround.botOfTidyUp(record.sessionId) &&
    usesPegolottiFullAccess(botOfHomeWorkspace(bots(), record.location.workspaceId))
      ? 'full-access'
      : undefined
}
