// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type {
  PegolottiStoreProduct,
  PegolottiStoreProductDetails
} from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiRestaurantStore } from './PegolottiRestaurantStore'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const profileId = 'restaurant-de-recette'
const lemon: PegolottiStoreProduct = {
  id: '11111111-1111-4111-8111-000000000004',
  name: 'Citron',
  unit: 'piece',
  createdAt: '2026-01-01T00:00:00.000Z'
}
const original = useAppStore.getState()

afterEach(() => {
  cleanup()
  useAppStore.setState({
    activeOrcaProfileId: original.activeOrcaProfileId,
    orcaProfileSwitching: original.orcaProfileSwitching
  })
  vi.unstubAllGlobals()
})

it('opens the article before its data is ready and retries in the same dialog', async () => {
  const firstAttempt = Promise.withResolvers<PegolottiStoreProductDetails>()
  const api = {
    basketDraft: async () => ({ needs: [], terms: [], revision: 'a'.repeat(64) }),
    onSupplierChange: () => () => {},
    restaurantStore: {
      listProducts: async () => [lemon],
      product: vi
        .fn<() => Promise<PegolottiStoreProductDetails>>()
        .mockReturnValueOnce(firstAttempt.promise)
        .mockResolvedValue({ product: lemon, offers: [], history: [] })
    }
  }
  vi.stubGlobal('api', { pegolotti: api })
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  render(
    <PegolottiRestaurantStore
      api={api as unknown as React.ComponentProps<typeof PegolottiRestaurantStore>['api']}
      onOpenChat={() => {}}
    />
  )

  const trigger = await screen.findByRole('button', { name: 'Citron' })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Citron' })
  firstAttempt.reject(new Error('Article momentanément indisponible'))
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Réessayer' }))
  await within(dialog).findByRole('tab', { name: 'Références' })
  fireEvent.click(dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!)
})
