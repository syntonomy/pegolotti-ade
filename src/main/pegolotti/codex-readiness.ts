import { isAbsolute, join } from 'node:path'
import type {
  PegolottiCodexReadiness,
  PegolottiCodexRuntime
} from '../../shared/pegolotti-codex-readiness'
import { CODEX_MINIMUM_SUPPORTED_VERSION } from '../../shared/agent-launch/startup/codex-cli-installation'
import { hasExplicitTuiLaunchCommand } from '../../shared/agent-launch/startup/tui-agent-launch-command-override'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { nativeChatShellEnvironmentPolicy } from '../../shared/native-chat/settings/native-chat-shell-environment'
import { overlayEnvironmentVariables } from '../../shared/shell/launch/environment-overlay'
import { checkAgentCliVersion } from '../agent-launch/preflight/agent-cli-version-probe'
import { readStoredCodexCredentialStateAsync } from '../codex-accounts/credentials/managed-codex-auth-readiness'
import { getSystemCodexHomePath } from '../codex/configuration/homes/codex-home-paths'
import { readCodexCliVersion } from '../codex/structured/launch/codex-cli-installation-error'
import { peekManagedAgentCommand } from '../managed-agent-cli/managed-agent-cli-registry'
import { resolveStructuredAgentCommandAsync } from '../native-chat/agent-launch/structured-agent-command-resolution'
import { structuredAgentSettingsEnv } from '../runtime/agent-session/environment/structured-agent-launch-env'
import {
  hostShellEnvironment,
  structuredAgentBaseEnvironment
} from '../runtime/agent-session/environment/structured-agent-shell-environment'
import type { LaunchEnvironmentSettings } from '../runtime/agent-session/launch/structured-agent-launch-support'

const minimumVersion = CODEX_MINIMUM_SUPPORTED_VERSION

export const unavailablePegolottiCodexRuntime: PegolottiCodexRuntime = {
  minimumVersion,
  state: 'unavailable',
  source: null,
  version: null
}

export async function readPegolottiCodexRuntime(
  settings: LaunchEnvironmentSettings,
  env: Record<string, string>
): Promise<PegolottiCodexRuntime> {
  // A status read can run Codex's version command, never an arbitrary configured command.
  if (hasExplicitTuiLaunchCommand(settings, 'codex')) {
    return { ...unavailablePegolottiCodexRuntime, source: 'external' }
  }
  try {
    const { command, prefixArgs } = await resolveStructuredAgentCommandAsync(
      'codex',
      settings,
      { pathEnv: env.PATH ?? env.Path, homePath: env.HOME ?? env.USERPROFILE },
      { readOnly: true }
    )
    if (!isAbsolute(command)) {
      return { ...unavailablePegolottiCodexRuntime, state: 'missing' }
    }
    const managed = peekManagedAgentCommand('codex')
    const source =
      managed &&
      normalizeRuntimePathForComparison(managed) === normalizeRuntimePathForComparison(command)
        ? 'managed'
        : 'external'
    if (/^[\\/]{2}/.test(command)) {
      return { ...unavailablePegolottiCodexRuntime, source }
    }
    const check = await checkAgentCliVersion(
      { program: command, prefixArgs, env },
      [minimumVersion],
      readCodexCliVersion
    )
    if (check.status === 'ready' || check.status === 'tooOld') {
      return {
        minimumVersion,
        source,
        version: check.version,
        state: check.status === 'ready' ? 'ready' : 'incompatible'
      }
    }
    return {
      ...unavailablePegolottiCodexRuntime,
      source,
      state: check.status === 'missing' ? 'missing' : 'unavailable'
    }
  } catch {
    return unavailablePegolottiCodexRuntime
  }
}

export async function readPegolottiCodexAccount(
  env: Record<string, string>,
  readLaunchHome: (env: NodeJS.ProcessEnv) => string | null
): Promise<PegolottiCodexReadiness['account']> {
  if (env.OPENAI_API_KEY?.trim()) {
    return 'signed_in'
  }
  try {
    const home = readLaunchHome(env) ?? getSystemCodexHomePath()
    if (!isAbsolute(home) || /^[\\/]{2}/.test(home)) {
      return 'unknown'
    }
    switch (await readStoredCodexCredentialStateAsync(join(home, 'auth.json'))) {
      case 'present':
        return 'signed_in'
      case 'missing':
      case 'no-credential':
        return 'not_signed_in'
      case 'incomplete':
      case 'unreadable':
        return 'unknown'
    }
  } catch {
    return 'unknown'
  }
}

export async function readPegolottiCodexEnvironment(
  settings: LaunchEnvironmentSettings
): Promise<Record<string, string>> {
  // Read the existing shell snapshot. Opening a status card must not start a login shell.
  const base = structuredAgentBaseEnvironment({
    shellEnv: await hostShellEnvironment(true),
    policy: nativeChatShellEnvironmentPolicy(settings)
  })
  return overlayEnvironmentVariables(
    base,
    structuredAgentSettingsEnv('codex', settings),
    process.platform
  )
}
