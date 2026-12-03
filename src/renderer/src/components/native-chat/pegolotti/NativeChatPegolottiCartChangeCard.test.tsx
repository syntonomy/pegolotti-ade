// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatPegolottiCartChangeCard } from './NativeChatPegolottiCartChangeCard'
import { installFrenchPegolottiUi } from '../../pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

it('confirms the prepared supplier action only when the user clicks it', async () => {
  const confirm = vi.fn(async (_id: string) => {})
  render(
    <NativeChatPegolottiCartChangeCard
      result={{
        kind: 'cart-change',
        supplierId: 'halal-food-service',
        intentId: 'cc9221a2-61fc-4cb1-a0f4-c9c5546db77e',
        label: 'Ajouter au panier · Farine × 2'
      }}
      confirm={confirm}
    />
  )
  expect(confirm).not.toHaveBeenCalled()
  const button = screen.getByRole('button', { name: 'Appliquer au panier' })
  await act(async () => {
    fireEvent.click(button)
    fireEvent.click(button)
  })
  expect(confirm).toHaveBeenCalledExactlyOnceWith('cc9221a2-61fc-4cb1-a0f4-c9c5546db77e')
  expect(screen.getByRole('status')).toBeTruthy()
})
