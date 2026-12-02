// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PegolottiNavigation } from './PegolottiNavigation'

vi.mock('@/store', () => ({
  useAppStore: (select: (state: unknown) => unknown) =>
    select({ settings: { pluginSystemEnabled: false } })
}))
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => false }))

afterEach(cleanup)

it('opens the real business pages even with workspace plugins disabled', () => {
  const navigate = vi.fn()
  render(
    <PegolottiNavigation
      active="suppliers"
      expertMode={false}
      onNavigate={navigate}
      onCreateAgent={() => {}}
      onOpenSettings={() => {}}
    />
  )

  fireEvent.click(screen.getByRole('button', { name: 'Stocks' }))
  fireEvent.click(screen.getByRole('button', { name: 'Trésorerie' }))

  expect(navigate.mock.calls).toEqual([['stocks'], ['treasury']])
})
