// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import {
  makeCreatedAgentWorktree,
  seedEmptyActivatableWorktree
} from '../worktree-activation-created-agent.test-fixture'
import { ensureWorktreeHasInitialTerminal } from './worktree-initial-terminal-seeding'
import { shouldSeedDefaultSurface } from './automatic-default-surface'

vi.mock('../../../../../../shared/mac-app-store', () => ({ isMacAppStoreBuild: true }))

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('keeps a local Lite workspace empty when activation has no chat to open', () => {
  const workspaceId = FLOATING_TERMINAL_WORKTREE_ID
  const state = useAppStore.getState()
  expect(shouldSeedDefaultSurface(workspaceId, 0)).toBe(false)
  expect(ensureWorktreeHasInitialTerminal(state, workspaceId)).toBeNull()
  expect(useAppStore.getState().tabsByWorktree[workspaceId] ?? []).toEqual([])

  expect(
    ensureWorktreeHasInitialTerminal(state, workspaceId, undefined, undefined, undefined, {
      tabs: [{ command: 'pwd' }],
      runCommands: true
    })
  ).toBeNull()
  expect(useAppStore.getState().tabsByWorktree[workspaceId] ?? []).toEqual([])
})

it('still opens an initial terminal on a connected SSH host from Lite', () => {
  const worktree = makeCreatedAgentWorktree()
  seedEmptyActivatableWorktree(worktree)
  useAppStore.setState((state) => ({
    activeWorktreeId: worktree.id,
    activeWorkspaceExecutionHostId: 'ssh:remote',
    repos: state.repos.map((repo) => ({ ...repo, connectionId: 'remote' })),
    sshConnectionStates: new Map([
      ['remote', { targetId: 'remote', status: 'connected', error: null, reconnectAttempt: 0 }]
    ])
  }))
  expect(shouldSeedDefaultSurface(worktree.id, 0)).toBe(true)
  ensureWorktreeHasInitialTerminal(useAppStore.getState(), worktree.id)
  expect(useAppStore.getState().tabsByWorktree[worktree.id]).toMatchObject([
    { worktreeId: worktree.id }
  ])
  expect(useAppStore.getState().unifiedTabsByWorktree[worktree.id]).toMatchObject([
    { contentType: 'terminal' }
  ])
})
