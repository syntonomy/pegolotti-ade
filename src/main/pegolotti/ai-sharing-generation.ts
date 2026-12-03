import { planCommitMessageGeneration } from '../../shared/source-control/ai/generation/commit-message-plan'
import { mergeCommandEnvironment } from '../../shared/shell/launch/command-environment'
import type { ResolvedSourceControlAiGenerationParams } from '../../shared/source-control/ai/source-control-ai-operation-resolution'
import { commandBackslashMode } from '../text-generation/agent-generation-request'
import { resolveCodexHomeProcessLockKeyForSpawnEnv } from '../codex-cli/codex-home-process-lock'
import { cancelLocalGeneration } from '../text-generation/execution/source-control-generation-lanes'
import { resolveStructuredClaudeAccountHomePath } from '../runtime/agent-session/environment/structured-agent-account-home'
import { getClaudeProfileRouter } from '../claude-accounts/profiles/routing/claude-profile-installed-router'
import type { AgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionSharingPolicy } from '../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import type {
  CommitMessageGenerationTarget,
  TextGenerationOperation
} from '../text-generation/source-control-text-generation-types'

export type PegolottiGenerationPermission = <T>(
  params: ResolvedSourceControlAiGenerationParams,
  target: CommitMessageGenerationTarget,
  run: (shouldExecute?: () => boolean) => Promise<T>
) => Promise<T | null>

export async function runPegolottiAuthorizedGeneration<T>(input: {
  policy: AgentSessionSharingPolicy | undefined
  params: ResolvedSourceControlAiGenerationParams
  target: CommitMessageGenerationTarget
  operation: TextGenerationOperation
  run: (shouldExecute?: () => boolean) => Promise<T>
  shouldExecute?: () => boolean
}): Promise<T | null> {
  const { policy, params, target } = input
  if (!policy) {
    return input.run(input.shouldExecute)
  }
  if (target.kind !== 'local' || target.wslDistro) {
    return null
  }
  const plan = planCommitMessageGeneration(
    { ...params, backslash: commandBackslashMode(target) },
    ''
  )
  if (!plan.ok) {
    return null
  }
  const environment = mergeCommandEnvironment(target.env, plan.plan.env, process.platform)
  const launchEnv = Object.fromEntries(
    Object.entries(environment ?? process.env).flatMap(([key, value]) =>
      typeof value === 'string' ? [[key, value]] : []
    )
  )
  let authorization
  try {
    const accountHome: AgentSessionAccountHome | undefined =
      params.agentId === 'codex'
        ? { variable: 'CODEX_HOME', path: resolveCodexHomeProcessLockKeyForSpawnEnv(environment) }
        : params.agentId === 'claude'
          ? {
              variable: 'CLAUDE_CONFIG_DIR',
              path:
                launchEnv.CLAUDE_CONFIG_DIR?.trim() ||
                (await resolveStructuredClaudeAccountHomePath({
                  launchEnv,
                  wslDistro: null,
                  purpose: 'identity',
                  getClaudeConfigDirectory: () => getClaudeProfileRouter()?.systemDefaultHome()
                }))
            }
          : undefined
    authorization = await policy.authorize({
      agent: params.agentId,
      launchDirectory: target.cwd,
      launchArgs: plan.plan.policyProbeArgs,
      launchEnv,
      options: { model: params.model },
      accountHome
    })
  } catch {
    return null
  }
  const current = (): boolean => {
    try {
      authorization.assertCurrent()
      return input.shouldExecute?.() !== false
    } catch {
      return false
    }
  }
  const unsubscribe = policy.subscribe(() => {
    if (!current()) {
      cancelLocalGeneration(input.operation, target.cwd, target.laneId)
    }
  })
  try {
    if (!current()) {
      return null
    }
    const result = await input.run(current)
    return current() ? result : null
  } finally {
    unsubscribe()
  }
}
