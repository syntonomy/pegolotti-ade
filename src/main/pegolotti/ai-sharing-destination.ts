import { isAbsolute } from 'node:path'
import type { AgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isLegacyAgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { agentSessionProviderHandleChainHead } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { resolveStructuredAgentCommandAsync } from '../native-chat/agent-launch/structured-agent-command-resolution'
import { structuredAgentConfiguredArgs } from '../native-chat/agent-launch/structured-agent-configured-args'
import {
  runCodexAppServerSession,
  type CodexAppServerRpc
} from '../codex/app-server/codex-app-server-session'
import { CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS } from '../codex-cli/codex-read-only-app-server-args'
import { codexStructuredLaunchArgs } from '../codex/structured/launch/codex-structured-launch-args'
import { pathEnvRelativeTo } from '../../shared/shell/command-resolution/node-cli-command-resolution'
import {
  readCodexSharingDestination,
  readCodexThreadSharingProvider
} from '../codex/structured/launch/codex-sharing-destination'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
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
  const recordHome = input.record?.launchedAccount?.accountHome ?? input.record?.accountHome
  const originalHome =
    recordHome &&
    isLegacyAgentSessionAccountHome(recordHome) &&
    recordHome.variable === 'CODEX_HOME' &&
    isAbsolute(recordHome.path)
      ? recordHome.path
      : null
  const changedHome =
    originalHome &&
    normalizeRuntimePathForComparison(originalHome) !== normalizeRuntimePathForComparison(home)
  const deadline = Date.now() + 8_000
  try {
    const invocation = await resolveStructuredAgentCommandAsync('codex', settings, {
      pathEnv: pathEnvRelativeTo(input.launchEnv.PATH ?? input.launchEnv.Path, launchDirectory),
      homePath: input.launchEnv.HOME ?? input.launchEnv.USERPROFILE
    })
    const args = codexStructuredLaunchArgs(
      input.launchArgs ?? structuredAgentConfiguredArgs('codex', settings)
    )
    const probe = <T>(probeHome: string, read: (rpc: CodexAppServerRpc) => Promise<T>) => {
      const timeoutMs = deadline - Date.now()
      if (timeoutMs <= 0) {
        throw new Error('pegolotti_ai_sharing_probe_expired')
      }
      return runCodexAppServerSession(
        {
          command: invocation.command,
          args: [...invocation.prefixArgs, ...args, ...CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS],
          cliPath: invocation.command,
          env: { ...input.launchEnv, CODEX_HOME: probeHome },
          cwd: launchDirectory,
          timeoutMs,
          experimentalApi: true,
          treeKillOnFinish: true
        },
        read
      )
    }
    return await probe(home, async (rpc) => {
      let threadModelProvider: string | null | undefined
      if (nativeThreadId && changedHome) {
        try {
          threadModelProvider = await readCodexThreadSharingProvider(rpc, nativeThreadId)
        } catch {
          // A not-yet-migrated thread is still local to the last observed account.
          threadModelProvider = await probe(originalHome, (sourceRpc) =>
            readCodexThreadSharingProvider(sourceRpc, nativeThreadId)
          )
        }
        if (!threadModelProvider) {
          return null
        }
      }
      return readCodexSharingDestination(rpc, {
        home,
        cwd: launchDirectory,
        ...(threadModelProvider ? { threadModelProvider } : { threadId: nativeThreadId })
      })
    })
  } catch {
    return null
  }
}
