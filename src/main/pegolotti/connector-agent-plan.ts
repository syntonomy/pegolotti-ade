import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  normalizeNativeChatTaskList,
  type NativeChatTaskList
} from '../../shared/native-chat/input/task-lists/native-chat-task-list'
import { CODEX_PLAN_UPDATED_FRAME_KIND } from '../../shared/native-chat/transcript/notices/native-chat-provider-frame-summary'
import { connectorProgressJson } from './connector-progress-report'

export type ConnectorAgentPlan = {
  itemId: string
  sequence: number
  revision: number
  list: NativeChatTaskList
}

export function connectorAgentPlan(item: AgentJournalRenderItem): ConnectorAgentPlan | undefined {
  if (item.agentId || item.producerKind === 'background') {
    return
  }
  const body = item.body
  const frame = body.kind === 'status' ? body.providerFrame : undefined
  const toolName = body.kind === 'tool-call' ? body.name.replace(/^functions\./, '') : undefined
  const custom = toolName === 'mettre_a_jour_plan_connecteur'
  if (custom && body.kind === 'tool-call') {
    let result = body.output?.truncated ? undefined : connectorProgressJson(body.output?.head)
    if (typeof result?.text === 'string') {
      result = connectorProgressJson(result.text)
    }
    if (result?.status !== 'plan-recorded') {
      return
    }
  }
  const list =
    frame?.provider === 'codex' &&
    frame.kind === CODEX_PLAN_UPDATED_FRAME_KIND &&
    !frame.payload.truncated
      ? normalizeNativeChatTaskList('update_plan', frame.payload.head)
      : body.kind === 'tool-call' && body.state === 'completed'
        ? normalizeNativeChatTaskList(custom ? 'update_plan' : (toolName ?? ''), body.input)
        : null
  return list
    ? {
        itemId: item.itemId,
        sequence: item.sequence,
        revision: item.revision,
        list
      }
    : undefined
}
