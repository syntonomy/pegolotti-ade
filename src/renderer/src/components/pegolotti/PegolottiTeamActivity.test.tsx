// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PegolottiTeamActivity } from './PegolottiTeamActivity'
import type { PegolottiWorldActor } from './world/usePegolottiWorldActors'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const mock = vi.hoisted(() => ({ openConversation: vi.fn(), navigate: vi.fn(() => true) }))
vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation: mock.openConversation
}))
vi.mock('@/app-shell/pegolotti-navigation-intent', () => ({
  requestPegolottiNavigation: mock.navigate
}))
vi.mock('@/store', () => ({
  useAppStore: { getState: () => ({ activeOrcaProfileId: 'restaurant' }) }
}))
vi.mock('./world/usePegolottiWorldActors', () => ({ usePegolottiWorldActors: () => actors }))

const base = { profileId: 'restaurant', hostId: 'local', state: 'busy', color: '#38578e' } as const
const actors: PegolottiWorldActor[] = [
  {
    ...base,
    id: 'supplier-chat',
    botId: 'supplier-chat',
    name: 'Agent Fournisseurs',
    action: 'Navigateur en cours',
    session: {
      sessionId: 'chat-session-fournisseur',
      worktreeId: 'folder:agent-fournisseurs',
      hostId: 'local'
    }
  },
  {
    ...base,
    id: 'products',
    botId: 'products',
    name: 'Agent Produits',
    productReview: {
      kind: 'review',
      botId: 'products',
      sessionId: 'chat-revue-produits',
      worktreeId: 'folder:produits',
      phase: 'working',
      proof: {
        turnItemId: 'turn-revue',
        step: { kind: 'catalogue', itemId: 'outil-candidats', observedAt: 1_700_000_000_000 }
      }
    }
  },
  {
    ...base,
    id: 'invoices',
    botId: 'invoices',
    name: 'Agent Factures',
    invoiceAnalysis: {
      batchId: 'lot-metro',
      supplierId: 'metro',
      startedAt: '2026-11-22T00:00:00Z',
      completed: 4,
      total: 12
    }
  },
  {
    ...base,
    id: 'decisions',
    botId: 'decisions',
    name: 'Décisions utilisateur',
    action: '419 à valider'
  }
]

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('shows independent live operations while linking the exact product proof and invoice batch', () => {
  const onOpened = vi.fn()
  render(<PegolottiTeamActivity onOpened={onOpened} />)

  expect(screen.getByText(/Dernière étape · Recherche de références/u)).toBeTruthy()
  expect(screen.getByText(/4\/12 dans ce lot/u)).toBeTruthy()
  expect(screen.queryByText('419 à valider')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Voir la conversation' }))
  expect(mock.openConversation).toHaveBeenCalledWith({
    profileId: 'restaurant',
    sessionId: 'chat-revue-produits',
    worktreeId: 'folder:produits',
    target: { kind: 'local' },
    displayName: 'Agent Produits',
    onOpened
  })
  fireEvent.click(screen.getByRole('button', { name: 'Suivre les factures' }))
  expect(mock.navigate).toHaveBeenCalledWith({ destination: 'invoices', supplierId: 'metro' })
})

it('opens the exact observed native session even without a separate business progress card', () => {
  const onOpened = vi.fn()
  render(<PegolottiTeamActivity onOpened={onOpened} />)
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la conversation en cours' }))
  expect(mock.openConversation).toHaveBeenCalledWith({
    profileId: 'restaurant',
    sessionId: 'chat-session-fournisseur',
    worktreeId: 'folder:agent-fournisseurs',
    target: { kind: 'local' },
    displayName: 'Agent Fournisseurs',
    onOpened
  })
})
