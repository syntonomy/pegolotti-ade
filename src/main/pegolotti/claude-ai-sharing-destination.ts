import { isAbsolute } from 'node:path'
import type {
  PegolottiAiDestinationRequest,
  PegolottiAiDestination,
  PegolottiAiDestinationSettings
} from './ai-sharing-destination'
import { isLegacyAgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { resolveStructuredAgentCommandAsync } from '../native-chat/agent-launch/structured-agent-command-resolution'
import { structuredAgentConfiguredArgs } from '../native-chat/agent-launch/structured-agent-configured-args'
import { runClaudeListing } from '../claude/model-catalog/claude-model-catalog-probe'
import { readClaudeControlResponses } from '../claude/sdk-transport/claude-control-responses'
import {
  claudeDiscoveryArgs,
  claudeDiscoveryOptions
} from '../claude/structured/launch/claude-discovery-options'
import { claudeStructuredAuthPolicyForSettings } from '../claude-accounts/runtime-auth/claude-structured-auth-policy'
import { buildClaudeChildProcessEnv } from '../claude/child-process/claude-child-process-environment'
import {
  claudeConfigDirEnvPatch,
  withoutInheritedClaudeConfigDir
} from '../claude/structured/launch/claude-config-dir-pin'
import { claudeSharingDestination } from '../claude/structured/launch/claude-sharing-destination'
import { withoutRejectedClaudeApiKey } from '../claude/configuration/claude-rejected-api-key'

export async function resolveClaudeAiSharingDestination(
  input: PegolottiAiDestinationRequest,
  settings: PegolottiAiDestinationSettings &
    Parameters<typeof claudeStructuredAuthPolicyForSettings>[0]
): Promise<PegolottiAiDestination | null> {
  if (
    input.agent !== 'claude' ||
    !input.accountHome ||
    !isLegacyAgentSessionAccountHome(input.accountHome) ||
    input.accountHome.variable !== 'CLAUDE_CONFIG_DIR' ||
    !isAbsolute(input.accountHome.path) ||
    !input.launchDirectory ||
    !isAbsolute(input.launchDirectory) ||
    !input.launchEnv
  ) {
    return null
  }
  try {
    const launchDirectory = input.launchDirectory
    const launchEnv = { ...input.launchEnv }
    const accountHome = input.accountHome.path
    const childEnv = buildClaudeChildProcessEnv(launchEnv, {
      inheritedEnv: withoutInheritedClaudeConfigDir(process.env)
    })
    const environment = await withoutRejectedClaudeApiKey({
      ...childEnv,
      ...claudeConfigDirEnvPatch(accountHome, { env: childEnv })
    })
    const command = await resolveStructuredAgentCommandAsync('claude', settings, {
      pathEnv: environment.PATH ?? environment.Path ?? null,
      homePath: environment.HOME ?? environment.USERPROFILE
    })
    const configuredArgs =
      input.launchArgs ??
      input.record?.launchArgs ??
      structuredAgentConfiguredArgs('claude', settings)
    const discovery = claudeDiscoveryOptions({ configuredArgs })
    const model = input.options?.model ?? input.record?.options?.model
    if (model) {
      discovery.extraArgs.model = model
    }
    const stdout = await runClaudeListing(
      {
        resolveCommand: () => command,
        resolveEnv: () => environment,
        resolveInheritedEnv: async () => environment,
        resolveWorkingDirectory: () => launchDirectory,
        resolveAuthPolicy: () => claudeStructuredAuthPolicyForSettings(settings)
      },
      {
        accountHomePath: accountHome,
        cwd: launchDirectory,
        signal: AbortSignal.timeout(8000),
        site: 'pegolotti-claude-ai-destination',
        discovery: async () => claudeDiscoveryArgs(discovery),
        stdin: `${['get_settings', 'initialize']
          .map((subtype) =>
            JSON.stringify({
              type: 'control_request',
              request_id: `pegolotti-sharing-${subtype}`,
              request: { subtype }
            })
          )
          .join('\n')}\n`
      }
    )
    const responses = readClaudeControlResponses(stdout)
    return claudeSharingDestination({
      initialization: responses.get('pegolotti-sharing-initialize'),
      settings: responses.get('pegolotti-sharing-get_settings'),
      environment,
      accountHome
    })
  } catch {
    return null
  }
}
