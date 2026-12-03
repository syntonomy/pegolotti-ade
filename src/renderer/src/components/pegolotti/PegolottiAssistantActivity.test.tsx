// @vitest-environment happy-dom

import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { PegolottiAssistantActivity } from './PegolottiAssistantActivity'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const assistant = vi.hoisted(() => ({ hostId: 'local' as const, id: 'products' }))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      activeOrcaProfileId: 'fixture',
      setRightSidebarTab: () => {},
      setRightSidebarOpen: () => {}
    }),
    subscribe: () => () => {}
  }
}))

vi.mock('../bots/BotActivityPanel', async () => {
  const { useState } = await import('react')
  const { useBotItemOpenRequest } = await import('@/components/bots/items/bot-item-open')
  return {
    default: function NativeActivity() {
      const [uid, open] = useState<string | null>(null)
      useBotItemOpenRequest(assistant, open)
      return <output>{uid}</output>
    }
  }
})

afterEach(cleanup)

it('opens the same native item on the guided assistant screen when the chat requests it', async () => {
  render(<PegolottiAssistantActivity bot={assistant} />)
  expect(screen.queryByRole('dialog')).toBeNull()

  act(() => openBotItem(assistant, 'item-for-this-agent'))

  const panel = await screen.findByRole('dialog')
  expect(await within(panel).findByText('item-for-this-agent')).toBeTruthy()
})
