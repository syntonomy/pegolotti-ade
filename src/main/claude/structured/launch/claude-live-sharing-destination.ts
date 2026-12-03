import { claudeSharingDestination } from './claude-sharing-destination'
import type { ClaudeSession } from '../claude-structured-session-state'
import type { AgentSessionSharingDestination } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'

export async function readClaudeLiveSharing(
  session: ClaudeSession | undefined,
  timeoutMs = 8000
): Promise<AgentSessionSharingDestination | null> {
  if (!session || session.connection.closed || !session.connection.sharingEnvironment) {
    return null
  }
  try {
    const observed = await withTimeout(
      Promise.all([
        session.connection.initializationResult(),
        session.connection.getSettings({ timeoutMs })
      ]),
      timeoutMs,
      null
    )
    if (!observed || session.connection.closed) {
      return null
    }
    const [initialization, settings] = observed
    return claudeSharingDestination({
      initialization,
      settings,
      environment: session.connection.sharingEnvironment,
      accountHome: session.initialization.claudeConfigDir
    })
  } catch {
    return null
  }
}
