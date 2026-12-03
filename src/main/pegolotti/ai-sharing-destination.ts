import { isAbsolute } from 'node:path'
import type { AgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isLegacyAgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { agentSessionProviderHandleChainHead } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { resolveStructuredAgentCommandAsync } from '../native-chat/agent-launch/structured-agent-command-resolution'
import { structuredAgentConfiguredArgs } from '../native-chat/agent-launch/structured-agent-configured-args'
import { runCodexAppServerSession } from '../codex/app-server/codex-app-server-session'
import { CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS } from '../codex-cli/codex-read-only-app-server-args'
import { codexStructuredLaunchArgs } from '../codex/structured/launch/codex-structured-launch-args'
import { pathEnvRelativeTo } from '../../shared/shell/command-resolution/node-cli-command-resolution'
import { readCodexSharingDestination } from '../codex/structured/launch/codex-sharing-destination'
import { resolveClaudeAiSharingDestination } from './claude-ai-sharing-destination'
import type { claudeStructuredAuthPolicyForSettings } from '../claude-accounts/runtime-auth/claude-structured-auth-policy'

export type PegolottiAiDestinationRequest = {
  agent: string
  accountHome?: AgentSessionAccountHome | null
  launchDirectory?: string
  options?: Readonly<Record<string, string>>
  launchArgs?: readonly string[]
  launchEnv?: Readonly<Record<string, string>>
  record?: AgentSessionRecord
}

export type PegolottiAiDestination = {
  providerName: string
  endpoint: string
  destinationKey: string
}

export type PegolottiAiDestinationSettings = Parameters<typeof structuredAgentConfiguredArgs>[1] &
  Parameters<typeof resolveStructuredAgentCommandAsync>[1] &
  Parameters<typeof claudeStructuredAuthPolicyForSettings>[0]

export async function resolvePegolottiAiDestination(
  input: PegolottiAiDestinationRequest,
  settings: PegolottiAiDestinationSettings
): Promise<PegolottiAiDestination | null> {
  if (input.agent === 'claude') {
    return resolveClaudeAiSharingDestination(input, settings)
  }
  if (
    input.agent !== 'codex' ||
    !input.accountHome ||
    !isLegacyAgentSessionAccountHome(input.accountHome) ||
    input.accountHome.variable !== 'CODEX_HOME' ||
    !isAbsolute(input.accountHome.path) ||
    !input.launchDirectory ||
    !isAbsolute(input.launchDirectory) ||
    !input.launchEnv
  ) {
    return null
  }
  const home = input.accountHome.path
  const launchDirectory = input.launchDirectory
  const nativeThreadId = input.record
    ? agentSessionProviderHandleChainHead(input.record.providerHandleChain)?.handle.nativeId
    : undefined
  try {
    const invocation = await resolveStructuredAgentCommandAsync('codex', settings, {
      pathEnv: pathEnvRelativeTo(input.launchEnv.PATH ?? input.launchEnv.Path, launchDirectory),
      homePath: input.launchEnv.HOME ?? input.launchEnv.USERPROFILE
    })
    const args = codexStructuredLaunchArgs(
      input.launchArgs ?? structuredAgentConfiguredArgs('codex', settings)
    )
    return await runCodexAppServerSession(
      {
        command: invocation.command,
        args: [...invocation.prefixArgs, ...args, ...CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS],
        cliPath: invocation.command,
        env: { ...input.launchEnv, CODEX_HOME: home },
        cwd: input.launchDirectory,
        timeoutMs: 8_000,
        experimentalApi: true,
        treeKillOnFinish: true
      },
      (rpc) =>
        readCodexSharingDestination(rpc, { home, cwd: launchDirectory, threadId: nativeThreadId })
    )
  } catch {
    return null
  }
}
