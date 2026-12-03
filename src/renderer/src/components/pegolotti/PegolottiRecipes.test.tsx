// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import type { PegolottiRecipeArchiveApi } from '../../../../shared/pegolotti-recipe-archive'
import type {
  PegolottiRestaurantMenu,
  PegolottiRestaurantMenuApi
} from '../../../../shared/pegolotti-restaurant-menu'
import { PegolottiRecipes } from './PegolottiRecipes'
import { PegolottiRestaurantMenuImport } from './PegolottiRestaurantMenuImport'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation: vi.fn()
}))

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState())
  vi.unstubAllGlobals()
})

it('shows the saved menu selected by the agent after one import action', async () => {
  const profileId = 'restaurant'
  const url = 'https://www.ubereats.com/fr/store/chez-jeanne/1234abcd'
  const menu: PegolottiRestaurantMenu = {
    id: 'a'.repeat(64),
    platform: 'uber-eats',
    url,
    restaurantName: 'Chez Jeanne',
    capturedAt: '2026-11-25T15:00:00.000Z',
    coverage: 'partial',
    notices: [],
    categories: [
      {
        id: 'entrées',
        name: 'Entrées',
        items: [
          {
            id: 'soupe',
            name: 'Soupe de potimarron',
            priceCents: 750,
            currency: 'EUR',
            description: null,
            photoUrl: null,
            ingredients: [],
            optionGroups: []
          }
        ]
      }
    ]
  }
  const previous = { ...menu, id: 'b'.repeat(64), restaurantName: 'Ancienne carte' }
  let menus = [previous]
  let saved: Parameters<PegolottiRestaurantMenuApi['onSaved']>[0] | undefined
  const restaurantMenu = {
    list: vi.fn(async () => menus),
    startImport: vi.fn(async () => ({
      status: 'agent',
      bot: {
        name: 'Agent Recettes',
        hostId: 'local',
        pegolottiManagedRole: 'recipes',
        chatSessionId: 'recipes-chat',
        folderWorkspaceId: 'recipes-workspace'
      }
    })),
    onSaved: (listener: typeof saved) => {
      saved = listener
      return () => {
        saved = undefined
      }
    },
    save: vi.fn()
  }
  vi.stubGlobal('api', { pegolotti: { restaurantMenu } })
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  render(
    <PegolottiRecipes
      profileId={profileId}
      api={{} as PegolottiRecipeArchiveApi}
      initialMenuQuery="Un autre plat"
    />
  )

  await screen.findByRole('heading', { name: 'Ancienne carte' })
  fireEvent.click(screen.getByRole('button', { name: 'Importer une carte' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('Lien du restaurant'), {
    target: { value: url }
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Importer' }))
  await waitFor(() => {
    expect(restaurantMenu.startImport).toHaveBeenCalledWith({ profileId, url })
    expect(openPegolottiConversation).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'recipes-chat', profileId })
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  menus = [previous, menu]
  await act(async () => saved?.({ profileId: 'other-restaurant', id: menu.id }))
  expect(screen.queryByRole('heading', { name: 'Chez Jeanne' })).toBeNull()
  act(() => saved?.({ profileId, id: menu.id }))
  expect(await screen.findByRole('heading', { name: 'Chez Jeanne' })).toBeTruthy()
  expect(screen.getByRole('button', { name: /Soupe de potimarron/u })).toBeTruthy()
  expect(restaurantMenu.save).not.toHaveBeenCalled()
})

it('opens the same native portal for delivery setup and lets the user retry the import', async () => {
  const profileId = 'restaurant'
  const url = 'https://www.ubereats.com/fr/store/chez-jeanne/1234abcd'
  const pastedUrl = `${url}?utm_source=fiche`
  const startImport = vi
    .fn<PegolottiRestaurantMenuApi['startImport']>()
    .mockResolvedValueOnce({
      status: 'setup-required',
      url,
      message: 'Renseigne une adresse de livraison sur le portail.'
    })
    .mockResolvedValueOnce({
      status: 'imported',
      menu: {
        id: 'a'.repeat(64),
        platform: 'uber-eats',
        url,
        restaurantName: 'Chez Jeanne',
        capturedAt: '2026-11-25T15:00:00.000Z',
        coverage: 'extracted',
        notices: [],
        categories: []
      }
    })
  const openSource = vi.fn(async () => {})
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  render(<PegolottiRestaurantMenuImport api={{ startImport, openSource }} profileId={profileId} />)

  fireEvent.click(screen.getByRole('button', { name: 'Importer une carte' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Lien du restaurant'), { target: { value: pastedUrl } })
  fireEvent.click(dialog.getByRole('button', { name: 'Importer' }))
  const portal = await dialog.findByRole('button', { name: 'Ouvrir le portail' })
  fireEvent.click(portal)
  expect(openSource).toHaveBeenCalledWith({ profileId, url })
  await waitFor(() => expect(portal).toHaveProperty('disabled', false))
  fireEvent.click(dialog.getByRole('button', { name: 'Importer' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(startImport).toHaveBeenLastCalledWith({ profileId, url: pastedUrl })
})
