import { expect, it } from 'vitest'
import type { AppState } from '@/store/types'
import { selectFocusedChatTab } from './focused-chat-workers'

it('shows the focused history only for its current profile, assistant workspace and host', () => {
  const workspace = 'folder:agent-achats'
  const tab = {
    id: 'tab',
    worktreeId: workspace,
    executionHostId: 'runtime:server',
    contentType: 'agent-session',
    agentSessionAgent: 'codex'
  }
  const state = {
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    groupsByWorktree: { [workspace]: [{ id: 'group', activeTabId: 'tab' }] },
    activeGroupIdByWorktree: { [workspace]: 'group' },
    unifiedTabsByWorktree: { [workspace]: [tab] }
  } as unknown as AppState
  const scope = {
    profileId: 'restaurant',
    worktreeId: workspace,
    hostId: 'runtime:server'
  } as const

  expect(selectFocusedChatTab(state, workspace, scope)).toBe(tab)
  expect(selectFocusedChatTab(state, workspace, { ...scope, hostId: 'local' })).toBeNull()
  expect(
    selectFocusedChatTab(state, workspace, { ...scope, worktreeId: 'folder:factures' })
  ).toBeNull()
  expect(selectFocusedChatTab(state, workspace, { ...scope, profileId: 'other' })).toBeNull()
  expect(
    selectFocusedChatTab({ ...state, orcaProfileSwitching: true }, workspace, scope)
  ).toBeNull()
})
