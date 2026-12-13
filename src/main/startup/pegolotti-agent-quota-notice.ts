import type { Bot } from '../../shared/bot-types'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { requireStructuredHost } from '../bots/bot-chat-session'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiAgentQuotaHold } from './pegolotti-agent-quota-hold'
import { publishPegolottiBlocking } from './pegolotti-blocking-publication'

/** Whether the agent's AI quota holds its queue, told once to the owner while it lasts. */
export async function readNotifiedPegolottiAgentQuotaHold(
  runtime: OrcaRuntimeService,
  subject: string,
  bot: Bot
) {
  const host = await requireStructuredHost(runtime)
  const quotaHold = await readPegolottiAgentQuotaHold(host, bot.chatSessionId)
  publishPegolottiBlocking(
    runtimeBotOwnerNotice(runtime).notify,
    subject,
    quotaHold && { kind: 'ai-usage-limit', resetsAt: quotaHold.resetsAt },
    {
      worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
      ...(bot.chatSessionId && {
        paneKey: structuredAgentSessionPaneKey(
          structuredAgentSessionTabId(bot.chatSessionId),
          bot.chatSessionId
        )
      })
    }
  )
  return { host, quotaHold }
}
