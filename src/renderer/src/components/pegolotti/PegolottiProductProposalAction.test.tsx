// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PegolottiProductProposalAction } from './PegolottiProductProposalAction'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const { profile, navigate } = vi.hoisted(() => ({
  profile: { activeOrcaProfileId: 'restaurant' },
  navigate: vi.fn(() => true)
}))
vi.mock('@/store', () => ({
  useAppStore: Object.assign((select: (state: typeof profile) => unknown) => select(profile), {
    getState: () => profile
  })
}))
vi.mock('@/app-shell/pegolotti-navigation-intent', () => ({
  requestPegolottiNavigation: navigate
}))

afterEach(cleanup)

it('opens the recorded article and keeps a prose-only task in its native view', async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce({
      profileId: 'restaurant',
      uid: 'typed-item',
      productId: 'exact-article'
    })
    .mockResolvedValueOnce(null)
  const original = Object.getOwnPropertyDescriptor(window, 'api')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { pegolotti: { restaurantStore: { proposalReview: load } } }
  })
  try {
    const { rerender } = render(<PegolottiProductProposalAction key="typed" uid="typed-item" />)
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la décision dans Mon magasin' }))
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        destination: 'store',
        focus: { profileId: 'restaurant', productId: 'exact-article', proposalUid: 'typed-item' }
      })
    )
    navigate.mockClear()
    rerender(<PegolottiProductProposalAction key="legacy" uid="legacy-item" />)
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la décision dans Mon magasin' }))
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      'Les preuves restent dans cette tâche. La référence catalogue exacte reste à vérifier.'
    )
    expect(navigate).not.toHaveBeenCalled()
  } finally {
    if (original) {
      Object.defineProperty(window, 'api', original)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
  }
})
