import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  StructuredSessionOpenResult,
  StructuredSessionOpenSource
} from '../../../../../shared/agent-session/view/open-structured-agent-session'

const mocks = vi.hoisted(() => ({ interaction: vi.fn(), activateWorkspace: vi.fn() }))
vi.mock('./open-existing-structured-session', () => ({
  openDesktopStructuredSessionInteraction: mocks.interaction,
  revealStructuredSession: vi.fn()
}))
vi.mock('../../workspace/activation/worktree-activation', () => ({
  activateAndRevealWorktree: vi.fn(),
  activateAndRevealWorkspaceWithOutcome: mocks.activateWorkspace
}))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      activeWorktreeId: 'folder:shared',
      activeWorkspaceExecutionHostId: 'local',
      activeView: 'terminal'
    })
  }
}))

import { openDesktopStructuredSession } from './activate-ai-vault-structured-session'

const notFound: StructuredSessionOpenResult = {
  kind: 'failed',
  failure: { reason: 'unknown', beforeEffects: true }
}

function feedback() {
  return { unavailable: vi.fn(), gone: vi.fn(), hostCannotOpen: vi.fn(), notLocated: vi.fn() }
}

/** Opens `source` and has its host answer with `result`. */
async function answer(source: StructuredSessionOpenSource, result: StructuredSessionOpenResult) {
  const shown = feedback()
  mocks.interaction.mockImplementation(
    async (
      _source: unknown,
      options: { present: (result: StructuredSessionOpenResult) => void }
    ) => {
      options.present(result)
      return result
    }
  )
  await openDesktopStructuredSession(source, undefined, undefined, undefined, shown)
  return shown
}

beforeEach(() => vi.clearAllMocks())

it('reveals the precise host even when a workspace with the same ID is active', async () => {
  const opened: StructuredSessionOpenResult = {
    kind: 'opened',
    target: { worktreeId: 'folder:shared', sessionId: 'chat-factures' },
    tab: { id: 'tab-factures', sessionId: 'chat-factures' }
  }
  mocks.interaction.mockImplementationOnce(async (_source, options) => {
    options.present(opened)
    return opened
  })
  mocks.activateWorkspace.mockReturnValueOnce({ opened: { primaryTabId: 'tab-factures' } })
  const onOpened = vi.fn()

  await openDesktopStructuredSession(
    {
      kind: 'history',
      structuredSession: { sessionId: 'chat-factures', workspaceId: 'folder:shared' }
    },
    { kind: 'environment', environmentId: 'kitchen' },
    undefined,
    undefined,
    feedback(),
    { current: () => true, onOpened }
  )

  expect(mocks.activateWorkspace).toHaveBeenCalledWith('folder:shared', {
    executionHostId: 'runtime:kitchen',
    providesInitialSurface: true
  })
  expect(onOpened).toHaveBeenCalledWith(opened)
})

describe('an open its host answers with nothing found', () => {
  it('says a worker could not be located, not that a chat is pending', async () => {
    const shown = await answer(
      {
        kind: 'sender',
        party: { address: 'dispatch:ctx_remote', terminalHandle: null, orcaSessionId: null },
        messageIds: [],
        displayName: 'ENG-14275 worker'
      },
      notFound
    )
    expect(shown.notLocated).toHaveBeenCalledWith('ENG-14275 worker')
    expect(shown.unavailable).not.toHaveBeenCalled()
  })

  it("keeps the retry notice for a chat's own reopen", async () => {
    const shown = await answer(
      { kind: 'history', structuredSession: { sessionId: 's1', workspaceId: 'w1' } },
      notFound
    )
    expect(shown.unavailable).toHaveBeenCalled()
    expect(shown.notLocated).not.toHaveBeenCalled()
  })
})
