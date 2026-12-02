// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => {
  let profile = { activeOrcaProfileId: 'profile-a' }
  const watchers = new Set<(next: typeof profile, previous: typeof profile) => void>()
  return {
    getState: () => ({ ...profile, setRightSidebarTab: () => {}, setRightSidebarOpen: () => {} }),
    subscribe: (watcher: (next: typeof profile, previous: typeof profile) => void) => {
      watchers.add(watcher)
      return () => watchers.delete(watcher)
    },
    changeProfile: (activeOrcaProfileId: string) => {
      const previous = profile
      profile = { activeOrcaProfileId }
      watchers.forEach((watcher) => watcher(profile, previous))
    }
  }
})

vi.mock('@/store', () => ({ useAppStore: store }))

import { openBotItem, useBotItemOpenRequest, useHasBotItemOpenRequest } from './bot-item-open'

afterEach(cleanup)

const A = { hostId: 'local', id: 'bot-a' } as const
const B = { hostId: 'local', id: 'bot-b' } as const

it('opens a chip’s item only in its own bot’s panel, once, across remounts', () => {
  const openInB = vi.fn()
  renderHook(() => useBotItemOpenRequest(B, openInB))
  act(() => openBotItem(A, 'item-of-a'))
  expect(openInB).not.toHaveBeenCalled()

  const openInA = vi.fn()
  const first = renderHook(() => useBotItemOpenRequest(A, openInA))
  expect(openInA).toHaveBeenCalledExactlyOnceWith('item-of-a')

  // Switching bots and back, or settings and back, remounts the panel: the ask is already taken.
  first.unmount()
  const again = vi.fn()
  renderHook(() => useBotItemOpenRequest(A, again))
  expect(again).not.toHaveBeenCalled()
})

it('drops an unopened native request when the profile changes, including a return to its profile', () => {
  const guided = renderHook(() => useHasBotItemOpenRequest(A))
  act(() => openBotItem(A, 'item-from-first-profile'))
  expect(guided.result.current).toBe(true)

  act(() => store.changeProfile('profile-b'))
  expect(guided.result.current).toBe(false)
  act(() => store.changeProfile('profile-a'))
  const open = vi.fn()
  renderHook(() => useBotItemOpenRequest(A, open))
  expect(open).not.toHaveBeenCalled()

  act(() => openBotItem(A, 'fresh-item'))
  expect(open).toHaveBeenCalledExactlyOnceWith('fresh-item')
  expect(guided.result.current).toBe(false)
})
