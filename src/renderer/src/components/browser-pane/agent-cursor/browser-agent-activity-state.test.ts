import { describe, expect, it } from 'vitest'
import {
  readActiveBrowserAgentPageId,
  setBrowserAgentPageActive
} from './browser-agent-activity-state'

describe('active browser page attribution', () => {
  it('releases an observed page when another session or an unclaimed agent takes it over', () => {
    const page = 'shared-browser-page'
    const otherPage = 'side-chat-browser-page'
    const home = 'home-session'
    const sideChat = 'side-chat-session'
    const otherBot = 'other-bot-session'
    const worktree = 'assistant-workspace'
    try {
      setBrowserAgentPageActive(page, true, worktree, undefined, home)
      expect(readActiveBrowserAgentPageId([home, sideChat])).toBe(page)

      setBrowserAgentPageActive(otherPage, true, worktree, undefined, sideChat)
      expect(readActiveBrowserAgentPageId([home, sideChat])).toBe(otherPage)

      setBrowserAgentPageActive(otherPage, true, worktree, undefined, otherBot)
      expect(readActiveBrowserAgentPageId([home, sideChat])).toBe(page)

      setBrowserAgentPageActive(page, true, worktree)
      expect(readActiveBrowserAgentPageId([home, sideChat])).toBeNull()
      expect(readActiveBrowserAgentPageId([otherBot])).toBe(otherPage)

      setBrowserAgentPageActive(otherPage, false, worktree)
      expect(readActiveBrowserAgentPageId([otherBot])).toBeNull()
    } finally {
      setBrowserAgentPageActive(page, false, worktree)
      setBrowserAgentPageActive(otherPage, false, worktree)
    }
  })
})
