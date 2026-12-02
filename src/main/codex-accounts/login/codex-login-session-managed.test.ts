import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveCodexCommand } from '../../codex-cli/command'
import { codexManagedExecutable } from '../../codex/managed-runtime/codex-managed-runtime'
import {
  prefersManagedPegolottiCodex,
  rememberManagedAgentRelease
} from '../../managed-agent-cli/managed-agent-cli-registry'
import { runCodexLoginSession } from './codex-login-session'

vi.mock('../../codex-cli/command', () => ({ resolveCodexCommand: vi.fn() }))
vi.mock('./codex-login-auth-snapshot', () => ({ readLoginAuthSnapshot: () => null }))
vi.mock('../../providers/shell-launch/windows/windows-interactive-login-spawn', () => ({
  buildWindowsHostInteractiveLoginSpawn: (command: string, args: string[]) => ({
    command,
    args,
    stdio: 'ignore'
  })
}))

afterEach(() => {
  rememberManagedAgentRelease('codex', null)
  vi.resetAllMocks()
})

it.each([
  ['guided', { pegolottiExpertMode: false }, true],
  ['Expert', { pegolottiExpertMode: true }, false],
  [
    'an explicit Codex command',
    { pegolottiExpertMode: false, agentCmdOverrides: { codex: 'custom-codex' } },
    false
  ]
] as const)(
  'uses the native host login with the configured binary policy for %s',
  async (_label, settings, preferManaged) => {
    const release = join(tmpdir(), 'fake-codex-login-release')
    const managed = codexManagedExecutable(release)
    const external = join(
      tmpdir(),
      'fake-user-codex',
      process.platform === 'win32' ? 'codex.exe' : 'codex'
    )
    const home = join(tmpdir(), 'fake-managed-codex-login-home')
    rememberManagedAgentRelease('codex', release)
    vi.mocked(resolveCodexCommand).mockReturnValue(external)
    const spawn = vi.fn(() => {
      throw new Error('End before spawn')
    })

    await expect(
      runCodexLoginSession(home, {
        wslCommand: 'wsl.exe',
        preferManagedCodex: prefersManagedPegolottiCodex(settings),
        spawn,
        killProcessTree: vi.fn(),
        setCancel: vi.fn(),
        onAuthUrl: vi.fn()
      })
    ).rejects.toThrow('End before spawn')

    expect(spawn).toHaveBeenCalledWith(
      expect.objectContaining({
        command: preferManaged ? managed : external,
        args: ['login'],
        env: expect.objectContaining({ CODEX_HOME: home })
      })
    )
  }
)
