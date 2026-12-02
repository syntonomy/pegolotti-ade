import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CODEX_MINIMUM_SUPPORTED_VERSION } from '../../shared/agent-launch/startup/codex-cli-installation'
import { readStoredCodexCredentialState } from '../codex-accounts/credentials/managed-codex-auth-readiness'
import { readCodexCliVersion } from '../codex/structured/launch/codex-cli-installation-error'
import {
  managedAgentCommand,
  onManagedAgentUse,
  peekManagedAgentCommand,
  rememberManagedAgentRelease
} from '../managed-agent-cli/managed-agent-cli-registry'
import { agentsWithChangedLaunchSettings } from '../native-chat/agent-model-catalog/agent-model-catalog-account-expiry'
import * as nativeCommandResolution from '../native-chat/agent-launch/structured-agent-command-resolution'
import { readPegolottiCodexAccount, readPegolottiCodexRuntime } from './codex-readiness'

vi.mock('../codex-accounts/credentials/managed-codex-auth-readiness', () => ({
  readStoredCodexCredentialState: vi.fn()
}))
vi.mock('../codex/structured/launch/codex-cli-installation-error', () => ({
  readCodexCliVersion: vi.fn()
}))
vi.mock(
  '../native-chat/agent-launch/structured-agent-command-resolution',
  async (importOriginal) => ({
    ...(await importOriginal<typeof nativeCommandResolution>()),
    resolveStructuredAgentCommand: vi.fn()
  })
)

const { resolveStructuredAgentCommand } = nativeCommandResolution
const release = join(tmpdir(), 'fake-pegolotti-codex-release')
const exe = process.platform === 'win32' ? 'codex.exe' : 'codex'
const managed = join(release, 'bin', exe)
const external = join(tmpdir(), 'fake-external-codex', exe)

beforeEach(() => {
  vi.resetAllMocks()
  rememberManagedAgentRelease('codex', null)
})

describe('Pegolotti Codex binary readiness', () => {
  it('reports the effective managed version without marking the release as used', async () => {
    const used = vi.fn()
    onManagedAgentUse(used)
    rememberManagedAgentRelease('codex', release)
    const nativeResolver = await vi.importActual<typeof nativeCommandResolution>(
      '../native-chat/agent-launch/structured-agent-command-resolution'
    )
    vi.mocked(resolveStructuredAgentCommand).mockImplementation((agent, settings, options, stock) =>
      nativeResolver.resolveStructuredAgentCommand(agent, settings, options, {
        ...stock,
        resolve: () => 'codex'
      })
    )
    vi.mocked(readCodexCliVersion).mockResolvedValue({ version: CODEX_MINIMUM_SUPPORTED_VERSION })

    expect(await readPegolottiCodexRuntime({}, {})).toEqual({
      source: 'managed',
      version: CODEX_MINIMUM_SUPPORTED_VERSION,
      minimumVersion: CODEX_MINIMUM_SUPPORTED_VERSION,
      state: 'ready'
    })
    expect(resolveStructuredAgentCommand).toHaveBeenCalledWith('codex', {}, expect.any(Object), {
      readOnly: true
    })
    expect(peekManagedAgentCommand('codex')).toBe(managed)
    expect(used).not.toHaveBeenCalled()
    expect(managedAgentCommand('codex')).toBe(managed)
    expect(used).toHaveBeenCalledWith('codex')
  })

  it('switches from an old external Codex in Expert mode to the managed copy in guided setup', async () => {
    rememberManagedAgentRelease('codex', release)
    const nativeResolver = await vi.importActual<typeof nativeCommandResolution>(
      '../native-chat/agent-launch/structured-agent-command-resolution'
    )
    vi.mocked(resolveStructuredAgentCommand).mockImplementation((agent, settings, options, stock) =>
      nativeResolver.resolveStructuredAgentCommand(agent, settings, options, {
        ...stock,
        resolve: () => external
      })
    )
    vi.mocked(readCodexCliVersion).mockResolvedValue({ version: '0.1.0' })
    expect(await readPegolottiCodexRuntime({ pegolottiExpertMode: true }, {})).toMatchObject({
      source: 'external',
      version: '0.1.0',
      state: 'incompatible'
    })
    expect(readCodexCliVersion).toHaveBeenCalledWith(expect.objectContaining({ program: external }))

    vi.mocked(readCodexCliVersion).mockResolvedValue({ version: CODEX_MINIMUM_SUPPORTED_VERSION })
    expect(await readPegolottiCodexRuntime({ pegolottiExpertMode: false }, {})).toMatchObject({
      source: 'managed',
      version: CODEX_MINIMUM_SUPPORTED_VERSION,
      state: 'ready'
    })
    expect(readCodexCliVersion).toHaveBeenLastCalledWith(
      expect.objectContaining({ program: managed })
    )
  })

  it('invalidates only the Codex model catalog when the binary preference changes', () => {
    expect(
      agentsWithChangedLaunchSettings({ pegolottiExpertMode: false }, { pegolottiExpertMode: true })
    ).toEqual(['codex'])
    expect(agentsWithChangedLaunchSettings({}, { pegolottiExpertMode: true })).toEqual([])
  })

  it('distinguishes no installation from a version that cannot be verified', async () => {
    vi.mocked(resolveStructuredAgentCommand).mockReturnValue({ command: 'codex', prefixArgs: [] })
    expect(await readPegolottiCodexRuntime({}, {})).toMatchObject({ state: 'missing' })
    expect(readCodexCliVersion).not.toHaveBeenCalled()

    vi.mocked(resolveStructuredAgentCommand).mockReturnValue({ command: external, prefixArgs: [] })
    vi.mocked(readCodexCliVersion).mockResolvedValue({ version: null })
    expect(await readPegolottiCodexRuntime({}, {})).toMatchObject({ state: 'unavailable' })
  })

  it('does not resolve or start a custom launch command during status checks', async () => {
    const settings = { agentCmdOverrides: { codex: 'a-custom-command' } }
    expect(await readPegolottiCodexRuntime(settings, {})).toMatchObject({
      source: 'external',
      state: 'unavailable'
    })
    expect(resolveStructuredAgentCommand).not.toHaveBeenCalled()
    expect(readCodexCliVersion).not.toHaveBeenCalled()
  })
})

describe('Pegolotti Codex account readiness', () => {
  it.each([
    ['present', 'signed_in'],
    ['missing', 'not_signed_in'],
    ['no-credential', 'not_signed_in'],
    ['unreadable', 'unknown'],
    ['incomplete', 'unknown']
  ] as const)('reads only the selected local home and maps %s to %s', (credential, expected) => {
    const home = join(tmpdir(), 'fake-pegolotti-codex-account')
    vi.mocked(readStoredCodexCredentialState).mockReturnValue(credential)
    expect(readPegolottiCodexAccount({}, () => home)).toBe(expected)
    expect(readStoredCodexCredentialState).toHaveBeenCalledWith(join(home, 'auth.json'))
  })

  it('leaves account ownership unknown when the active home is unreadable', () => {
    const readHome = () => {
      throw new Error('Temporary credential rotation')
    }
    expect(readPegolottiCodexAccount({}, readHome)).toBe('unknown')
    expect(readStoredCodexCredentialState).not.toHaveBeenCalled()
  })
})
