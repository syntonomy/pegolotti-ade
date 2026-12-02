import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PegolottiCodexRuntime } from '../../shared/pegolotti-codex-readiness'
import { registerPegolottiCodexIpc } from './pegolotti-codex-ipc'

const fixtures = vi.hoisted(() => {
  const sender = { mainFrame: {} }
  return {
    sender,
    handle: vi.fn(),
    readEnv: vi.fn(),
    readRuntime: vi.fn(),
    readAccount: vi.fn(),
    processState: {
      mainWindow: { webContents: sender },
      activeOrcaProfile: { profile: { id: 'first-profile' } },
      store: { getSettings: () => ({}) },
      codexRuntimeHome: { resolveHostCodexHomePathForLaunchReadOnly: () => null }
    }
  }
})

vi.mock('electron', () => ({ ipcMain: { handle: fixtures.handle } }))
vi.mock('./main-process-state', () => ({ mainProcessState: fixtures.processState }))
vi.mock('../pegolotti/codex-readiness', () => ({
  readPegolottiCodexEnvironment: fixtures.readEnv,
  readPegolottiCodexRuntime: fixtures.readRuntime,
  readPegolottiCodexAccount: fixtures.readAccount
}))

const runtime: PegolottiCodexRuntime = {
  state: 'ready',
  source: 'managed',
  version: '0.136.0',
  minimumVersion: '0.136.0'
}

beforeEach(() => {
  vi.resetAllMocks()
  fixtures.processState.activeOrcaProfile.profile.id = 'first-profile'
  fixtures.readEnv.mockResolvedValue({})
  fixtures.readAccount.mockReturnValue('not_signed_in')
})

function invokeReadiness(senderFrame = fixtures.sender.mainFrame) {
  const call = fixtures.handle.mock.lastCall
  expect(call?.[0]).toBe('pegolotti:codexReadiness')
  return call?.[1]({ sender: fixtures.sender, senderFrame })
}

describe('Pegolotti Codex readiness IPC', () => {
  it('only accepts the main window frame', async () => {
    registerPegolottiCodexIpc()
    await expect(invokeReadiness({})).rejects.toThrow('fenêtre principale')
    expect(fixtures.readEnv).not.toHaveBeenCalled()
  })

  it('coalesces overlapping reads but reads fresh state after completion', async () => {
    const check = Promise.withResolvers<PegolottiCodexRuntime>()
    fixtures.readRuntime.mockReturnValue(check.promise)
    registerPegolottiCodexIpc()

    const first = invokeReadiness()
    const overlapping = invokeReadiness()
    check.resolve(runtime)
    const expected = { profileId: 'first-profile', runtime, account: 'not_signed_in' }
    await expect(first).resolves.toEqual(expected)
    await expect(overlapping).resolves.toEqual(expected)
    expect(fixtures.readRuntime).toHaveBeenCalledTimes(1)

    fixtures.readAccount.mockReturnValue('signed_in')
    await expect(invokeReadiness()).resolves.toMatchObject({ account: 'signed_in' })
    expect(fixtures.readRuntime).toHaveBeenCalledTimes(2)
  })

  it('does not read credentials from a profile changed during the version check', async () => {
    const check = Promise.withResolvers<PegolottiCodexRuntime>()
    fixtures.readRuntime.mockReturnValue(check.promise)
    registerPegolottiCodexIpc()

    const pending = invokeReadiness()
    await vi.waitFor(() => expect(fixtures.readRuntime).toHaveBeenCalledOnce())
    fixtures.processState.activeOrcaProfile.profile.id = 'new-profile'
    check.resolve(runtime)
    await expect(pending).rejects.toThrow('profil actif a changé')
    expect(fixtures.readAccount).not.toHaveBeenCalled()
    await expect(invokeReadiness()).resolves.toMatchObject({ profileId: 'new-profile' })
  })
})
