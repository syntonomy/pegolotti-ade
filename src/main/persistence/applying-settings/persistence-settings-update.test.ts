import { closeTestStores, testState, createStore } from '../persistence-test-harness'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { newBotRecord } from '../../bots/bot-new-record'

const { loadUserSshConfigMock, sshConfigHostsToTargetsMock } = vi.hoisted(() => ({
  loadUserSshConfigMock: vi.fn(),
  sshConfigHostsToTargetsMock: vi.fn()
}))

vi.mock('../../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: loadUserSshConfigMock,
  sshConfigHostsToTargets: sshConfigHostsToTargetsMock
}))
const { trackMock, getCohortAtEmitMock } = vi.hoisted(() => ({
  trackMock: vi.fn(),
  getCohortAtEmitMock: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => testState.dir
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => {
      const decoded = ciphertext.toString('utf-8')
      if (!decoded.startsWith('encrypted:')) {
        throw new Error('invalid ciphertext')
      }
      return decoded.slice('encrypted:'.length)
    }
  }
}))

vi.mock('../../telemetry/client', () => ({
  track: trackMock
}))

vi.mock('../../telemetry/cohort-classifier', () => ({
  getCohortAtEmit: getCohortAtEmitMock
}))

describe('Store', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-test-'))
    trackMock.mockReset()
    getCohortAtEmitMock.mockReset()
    getCohortAtEmitMock.mockReturnValue({ nth_repo_added: 2 })
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('restores only the main assistant after bots were switched off in a desktop profile', async () => {
    let store = createStore()
    const main = {
      ...newBotRecord({ name: 'Assistant Pegolotti', agent: 'codex', permissionMode: 'ask' }, 1),
      id: 'principal',
      folder: 'assistant',
      folderWorkspaceId: 'assistant-workspace',
      pegolottiManagedRole: 'main-assistant' as const,
      pegolottiBullaysReadAccess: true,
      chatSessionId: 'discussion',
      paused: true,
      tidyUp: { on: true }
    }
    const optional = {
      ...newBotRecord({ name: 'Achats', agent: 'codex' }, 1),
      id: 'achats',
      folder: 'achats',
      folderWorkspaceId: 'achats-workspace'
    }
    store.saveBot(main)
    store.saveBot(optional)
    const { id } = store.createAutomation({
      name: 'Relever les prix',
      prompt: 'Relever les prix',
      agentId: 'codex',
      projectId: '',
      bot: { botId: 'principal', runsIn: 'new', resultsTo: 'chat' },
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: Date.UTC(2026, 10, 1)
    })
    await store.updateSettingsAndFlush({ botsEnabled: false })
    await closeTestStores()

    store = createStore({ storageAuthority: 'runtime' })
    expect(store.getSettings().botsEnabled).toBe(false)
    expect(store.getBots().find((bot) => bot.id === 'principal')?.paused).toBe(true)
    expect(store.getBots().find((bot) => bot.id === 'achats')?.paused).toBe(false)
    await closeTestStores()

    store = createStore({ pegolottiDesktop: true })
    expect(store.getSettings().botsEnabled).toBe(true)
    expect(store.getBots().find((bot) => bot.id === 'principal')).toMatchObject({
      id: 'principal',
      chatSessionId: 'discussion',
      folderWorkspaceId: 'assistant-workspace',
      paused: false,
      permissionMode: 'ask',
      pegolottiConnectorReadAccess: { bullays: true },
      tidyUp: { on: false }
    })
    expect(store.getBots().find((bot) => bot.id === 'achats')?.paused).toBe(true)
    expect(store.listAutomations().find((automation) => automation.id === id)).toMatchObject({
      enabled: false,
      prompt: 'Relever les prix'
    })
    expect((await store.updateSettingsAndFlush({ botsEnabled: false })).botsEnabled).toBe(true)
    store.saveBot(optional)
    await store.flushPendingOrThrowAsync()
    await closeTestStores()

    store = createStore({ pegolottiDesktop: true })
    expect(store.getBots().find((bot) => bot.id === 'achats')?.paused).toBe(false)
    expect(store.getBots().find((bot) => bot.id === 'principal')?.chatSessionId).toBe('discussion')
  })

  it('saves a pasted workspace directory with leading spaces as the absolute path it names', async () => {
    const store = await createStore()
    store.updateSettings({ workspaceDir: '/Users/me/dev' })
    const historyBefore = store.getSettings().workspaceDirHistory

    // Padding before an absolute path would otherwise resolve inside every repo.
    expect(store.updateSettings({ workspaceDir: '  /Users/me/dev' }).workspaceDir).toBe(
      '/Users/me/dev'
    )
    expect(store.getSettings().workspaceDirHistory).toEqual(historyBefore)
    // Trailing characters and relative paths can be real folder names.
    expect(store.updateSettings({ workspaceDir: '/tmp/workspaces ' }).workspaceDir).toBe(
      '/tmp/workspaces '
    )
    expect(store.updateSettings({ workspaceDir: ' ~notes' }).workspaceDir).toBe(' ~notes')
    if (process.platform === 'win32') {
      expect(store.updateSettings({ workspaceDir: ' C:\\work' }).workspaceDir).toBe('C:\\work')
    } else {
      // ~\ and a leading \ are relative off Windows, so the value stays exact.
      expect(store.updateSettings({ workspaceDir: ' ~\\work' }).workspaceDir).toBe(' ~\\work')
      expect(store.updateSettings({ workspaceDir: ' \\work' }).workspaceDir).toBe(' \\work')
    }
  })

  it('updateSettings deep-merges and clamps notification custom sound volume', async () => {
    const store = await createStore()
    store.updateSettings({
      notifications: {
        ...store.getSettings().notifications,
        enabled: false,
        customSoundPath: '/sounds/custom.wav'
      }
    })
    const updated = store.updateSettings({
      // @ts-expect-error -- Partial notification patches can arrive from older clients.
      notifications: { customSoundVolume: -20 }
    })

    expect(updated.notifications.customSoundVolume).toBe(0)
    expect(updated.notifications.enabled).toBe(false)
    expect(updated.notifications.customSoundPath).toBe('/sounds/custom.wav')
  })
})
