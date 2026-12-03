import type { CodexBundledToolPolicy } from './codex-bundled-tool-policy'
import { runCodexAppServerSession } from '../app-server/codex-app-server-session'

export function readBundledCodexGenerationMcp(
  policy: CodexBundledToolPolicy,
  launch: {
    command: string
    args: string[]
    cwd: string
    env?: NodeJS.ProcessEnv
    signal: AbortSignal
  }
): Promise<string[]> {
  return runCodexAppServerSession<string[]>(
    {
      ...launch,
      args: [...launch.args, 'app-server'],
      cliPath: launch.command,
      env: launch.env
        ? Object.fromEntries(
            Object.entries(launch.env).flatMap(([key, value]) =>
              typeof value === 'string' ? [[key, value]] : []
            )
          )
        : undefined,
      timeoutMs: 8000,
      treeKillOnFinish: true
    },
    (rpc) =>
      policy.assertMcpRequest(
        (method, params) => rpc.request(method, params, { timeoutMs: 3000 }),
        launch.cwd,
        'exec'
      )
  )
}
