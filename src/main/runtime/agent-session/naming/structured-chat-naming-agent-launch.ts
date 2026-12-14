import { basename, delimiter, dirname, extname, isAbsolute } from 'node:path'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { requireLegacyAgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { resolveTuiAgentLaunchEnv } from '../../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { overlayEnvironmentVariables } from '../../../../shared/shell/launch/environment-overlay'
import { acpLaunchSpecFor } from '../../../acp/launch/acp-launch-registry'
import { getClaudeProfileRouter } from '../../../claude-accounts/profiles/routing/claude-profile-installed-router'
import {
  claudeConfigDirEnvPatch,
  withoutInheritedClaudeConfigDir
} from '../../../claude/structured/launch/claude-config-dir-pin'
import { resolveClaudeStructuredLaunchHome } from '../../../claude/structured/launch/claude-structured-launch-home'
import type { CommitMessageGenerationTarget } from '../../../text-generation/source-control-text-generation-types'
import {
  resolveStructuredAgentCommandAsync,
  type StructuredAgentCommandSettings
} from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import { firstWindowsPathEnvKey } from '../../../../shared/shell/launch/cli-runtime-pairing-inputs'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'

/** The naming CLI is spawned by bare name; put the chat's own binary (Orca's managed copy when the
 *  user has no install) first on PATH so naming runs, and is authorized, as the chat does. */
async function withChatAgentFirstOnPath(
  agent: TuiAgent,
  env: Record<string, string | undefined>,
  settings: StructuredAgentCommandSettings
): Promise<Record<string, string | undefined>> {
  const windows = process.platform === 'win32'
  const pathKey = windows ? firstWindowsPathEnvKey(env) : 'PATH'
  let command: string
  try {
    const invocation = await resolveStructuredAgentCommandAsync(agent, settings, {
      pathEnv: env[pathKey] ?? null,
      homePath: env.HOME ?? env.USERPROFILE
    })
    if (invocation.prefixArgs.length > 0) {
      return env
    }
    command = invocation.command
  } catch {
    return env
  }
  const name = basename(command, windows ? extname(command) : '')
  if (!isAbsolute(command) || name.toLowerCase() !== agent) {
    return env
  }
  const separator = windows ? ';' : delimiter
  const rest = (env[pathKey] ?? process.env[pathKey] ?? '').split(separator).filter(Boolean)
  return { ...env, [pathKey]: [dirname(command), ...rest].join(separator) }
}

/** Default naming follows the native account binding; explicit recipes retain CLI routing. */
export async function chatNamingAgentTarget(
  record: AgentSessionRecord,
  cwd: string,
  resolveEnvironment: (agent: string) => Promise<Record<string, string>>,
  settings: Parameters<typeof resolveTuiAgentLaunchEnv>[1] & StructuredAgentCommandSettings
): Promise<CommitMessageGenerationTarget> {
  let env = await resolveEnvironment(record.provider)
  const spec = acpLaunchSpecFor(record.provider)
  if (spec) {
    env = spec.account.environment(record.accountHome, env)
    const deleted = spec.scrubEnvironment?.(env, process.env) ?? []
    const targetEnv: NodeJS.ProcessEnv = { ...env }
    for (const key of deleted) {
      targetEnv[key] = undefined
    }
    return { kind: 'local', cwd, env: targetEnv }
  }
  const home = requireLegacyAgentSessionAccountHome(record.accountHome)
  if (record.provider === 'claude') {
    env = overlayEnvironmentVariables(
      withoutInheritedClaudeConfigDir(env),
      resolveTuiAgentLaunchEnv('claude', settings),
      process.platform
    )
    const path = await resolveClaudeStructuredLaunchHome(getClaudeProfileRouter(), env, home.path)
    const patch = claudeConfigDirEnvPatch(path, { env })
    const pinned = { CLAUDE_CONFIG_DIR: undefined, ...env, ...patch }
    return { kind: 'local', cwd, env: await withChatAgentFirstOnPath('claude', pinned, settings) }
  }
  const pinned = { ...env, [home.variable]: home.path }
  return {
    kind: 'local',
    cwd,
    env:
      record.provider === 'codex'
        ? await withChatAgentFirstOnPath('codex', pinned, settings)
        : pinned
  }
}
