// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PegolottiAgentWorld from './PegolottiAgentWorld'
import { PegolottiWorldStage } from './PegolottiWorldStage'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'
import { worldHomeSupplier, worldRoleStation } from './world-role-stations'
import type { Bot } from '../../../../../shared/bot-types'
import { PEGOLOTTI_PURCHASING_TEMPLATE } from '../../../../../shared/bots/bot-template-catalog/pegolotti'
import { mergeWorldOrchestratedActors } from './world-orchestrated-work'
import type { PegolottiOrchestratedWork } from '../../../../../shared/pegolotti-orchestrated-work'

const mocks = vi.hoisted(() => ({
  openConversation: vi.fn(),
  openHome: vi.fn(),
  navigate: vi.fn(() => true),
  createScene: vi.fn(),
  setActors: vi.fn(),
  setSuppliers: vi.fn(),
  profileId: 'restaurant'
}))
const factures = {
  id: 'factures',
  profileId: 'restaurant',
  botId: 'agent-factures',
  hostId: 'local',
  name: 'Agent Factures',
  color: '#384e91',
  state: 'busy'
} satisfies PegolottiWorldActor
let current: PegolottiWorldActor
let otherActors: PegolottiWorldActor[]

vi.mock('@/lib/agent-session/open/open-pegolotti-conversation', () => ({
  openPegolottiConversation: mocks.openConversation
}))
vi.mock('@/lib/bot-catalog', () => ({ openBotChat: mocks.openHome }))
vi.mock('@/lib/bot-catalog-snapshot', () => ({ readHostBots: () => [] }))
vi.mock('@/lib/bot-hosts', () => ({
  botHostTarget: (host: string) => ({
    kind: 'environment',
    environmentId: host.slice('runtime:'.length)
  })
}))
vi.mock('@/app-shell/pegolotti-navigation-intent', () => ({
  requestPegolottiNavigation: mocks.navigate
}))
vi.mock('@/store', () => ({
  useAppStore: { getState: () => ({ activeOrcaProfileId: mocks.profileId }) }
}))
vi.mock('./usePegolottiWorldActors', () => ({
  usePegolottiWorldActors: () => [current, ...otherActors]
}))
vi.mock('./usePegolottiWorldBrowser', () => ({
  usePegolottiWorldBrowser: () => ({ canvas: null, openPage: null })
}))
vi.mock('./usePegolottiPortalPreview', () => ({ usePegolottiPortalPreview: () => null }))
vi.mock('./scene/pegolotti-world', () => ({ createPegolottiWorld: mocks.createScene }))

beforeEach(() => {
  vi.clearAllMocks()
  otherActors = []
  mocks.profileId = 'restaurant'
  mocks.createScene.mockResolvedValue({
    setActors: mocks.setActors,
    setSuppliers: mocks.setSuppliers,
    setBrowserFrame: vi.fn(),
    inspectBrowser: vi.fn(),
    dispose: vi.fn()
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly observed: IntersectionObserverCallback) {}
      observe() {
        this.observed([{ isIntersecting: true } as IntersectionObserverEntry], this as never)
      }
      disconnect() {}
    }
  )
})

it('keeps both agents in the same scene and follows their observed supplier work', async () => {
  current = factures
  const purchasing: PegolottiWorldActor = {
    ...factures,
    id: 'achats',
    botId: 'agent-achats',
    name: 'Agent Achats',
    worksite: { supplierId: 'metro', supplierName: 'METRO' }
  }
  const nextVisit: PegolottiWorldActor = {
    ...purchasing,
    worksite: { supplierId: 'bullays', supplierName: 'Bullay’s' }
  }
  otherActors = [purchasing]
  const view = render(<PegolottiAgentWorld />)
  await waitFor(() =>
    expect(mocks.setActors).toHaveBeenLastCalledWith([factures, purchasing], null)
  )

  const { onOpenActor } = mocks.createScene.mock.calls[0][1]
  act(() => onOpenActor(factures.id))
  expect(mocks.setActors).toHaveBeenLastCalledWith([factures, purchasing], factures.id)
  expect(mocks.openConversation).not.toHaveBeenCalled()
  expect(mocks.openHome).not.toHaveBeenCalled()
  act(() => onOpenActor(purchasing.id))
  expect(mocks.setActors).toHaveBeenLastCalledWith([factures, purchasing], purchasing.id)
  expect(screen.getByText('METRO')).toBeTruthy()

  otherActors = [nextVisit]
  view.rerender(<PegolottiAgentWorld />)
  expect(mocks.setActors).toHaveBeenLastCalledWith([factures, nextVisit], purchasing.id)
  expect(screen.getByText('Bullay’s')).toBeTruthy()
  expect(mocks.createScene).toHaveBeenCalledOnce()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('frames only the relevant participants across business screens without rebuilding the scene', async () => {
  const stocks = {
    ...factures,
    id: 'stocks',
    name: 'Agent Stocks',
    station: worldRoleStation({ pegolottiManagedRole: 'stocks' })
  }
  const legacyMetro = {
    ...factures,
    id: 'legacy-metro',
    botId: 'agent-metro',
    name: 'Pegolotti · METRO',
    state: 'idle',
    homeSupplierId: 'metro'
  } satisfies PegolottiWorldActor
  current = stocks
  otherActors = [factures, legacyMetro]
  const view = render(<PegolottiAgentWorld scope={{ role: 'stocks' }} conversation={stocks} />)
  await waitFor(() =>
    expect(mocks.setActors).toHaveBeenLastCalledWith(
      [stocks, factures, legacyMetro],
      stocks.id,
      expect.objectContaining({ participants: new Set(['stocks']) })
    )
  )
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByText('Agent Stocks')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Ouvrir Stocks' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Ouvrir la conversation' })).toBeNull()

  view.rerender(<PegolottiAgentWorld scope={{ supplierId: 'metro' }} />)
  expect(mocks.setActors).toHaveBeenLastCalledWith(
    [stocks, factures, legacyMetro],
    legacyMetro.id,
    {
      supplierId: 'metro',
      stationSlot: undefined,
      participants: new Set(['legacy-metro'])
    }
  )
  expect(screen.getByRole('button', { name: 'Ouvrir la conversation' })).toBeTruthy()
  view.rerender(<PegolottiAgentWorld scope={{ supplierId: 'metro' }} conversation={legacyMetro} />)
  expect(screen.queryByRole('button', { name: 'Ouvrir la conversation' })).toBeNull()

  view.rerender(<PegolottiAgentWorld scope={{ role: 'orders' }} />)
  expect(mocks.setActors).toHaveBeenLastCalledWith(
    [stocks, factures, legacyMetro],
    null,
    expect.objectContaining({ participants: new Set() })
  )
  expect(mocks.createScene).toHaveBeenCalledOnce()
})

it('uses the single configured supplier for a home station', () => {
  const legacy: Bot = {
    id: 'legacy-purchasing',
    name: 'Renommé',
    hostId: 'local',
    folder: 'purchasing',
    folderWorkspaceId: 'purchasing-home',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    templateId: PEGOLOTTI_PURCHASING_TEMPLATE,
    pegolottiConnectorReadAccess: { 'connector-0123456789abcdef': true }
  }
  expect(worldHomeSupplier(legacy)).toBe('connector-0123456789abcdef')
  expect(
    worldHomeSupplier({
      ...legacy,
      name: 'Pegolotti · Bullay’s',
      pegolottiConnectorReadAccess: undefined
    })
  ).toBeUndefined()
  expect(
    worldHomeSupplier({
      ...legacy,
      pegolottiConnectorReadAccess: {
        'connector-0123456789abcdef': true,
        'connector-fedcba9876543210': true
      }
    })
  ).toBeUndefined()
})

it('shows the live portal while the agent travels and restores it after close-up', async () => {
  const browserFrame = document.createElement('canvas')
  render(
    <PegolottiWorldStage
      actors={[factures]}
      suppliers={[]}
      selectedId={factures.id}
      browserFrame={browserFrame}
      portalSupplierName="Bullay’s"
      openPage={null}
      openActor={vi.fn()}
    />
  )

  const enlarge = await screen.findByRole('button', { name: 'Agrandir l’écran' })
  const preview = () => screen.queryByRole('img', { name: 'Aperçu du navigateur en direct' })
  expect(preview()?.contains(browserFrame)).toBe(true)
  fireEvent.click(enlarge)
  expect(preview()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Revenir à la scène' }))
  expect(preview()?.contains(browserFrame)).toBe(true)
})

it('opens the current connector task from its character without creating a bot or terminal', async () => {
  const task = {
    runId: 'run_connectors',
    taskId: 'task_aa1122334455',
    status: 'dispatched'
  } as const
  const work: PegolottiOrchestratedWork = {
    profileId: 'restaurant',
    runId: task.runId,
    taskId: task.taskId,
    dispatchId: 'ctx_0123456789ab',
    role: 'connectors',
    state: 'awaiting-answer',
    conversation: null,
    task: {
      kind: 'connector-request',
      card: {
        kind: 'connector-request',
        profileId: 'restaurant',
        name: 'Comptoir de recette',
        agent: 'started',
        task
      }
    }
  }
  current = mergeWorldOrchestratedActors([], 'restaurant', [work])[0]
  const read = vi.fn().mockResolvedValue({
    profileId: 'restaurant',
    activity: { coordinatorSessionIds: ['chat'], work: [work] }
  })
  vi.stubGlobal('api', { pegolotti: { orchestratedWork: read } })
  render(<PegolottiAgentWorld />)
  expect(current.botId).toBeUndefined()
  await waitFor(() => expect(mocks.setActors).toHaveBeenCalled())
  const { onOpenActor } = mocks.createScene.mock.calls[0][1]
  act(() => onOpenActor(current.id))
  fireEvent.click(screen.getByRole('button', { name: 'Voir la tâche' }))
  await waitFor(() =>
    expect(mocks.navigate).toHaveBeenCalledWith({
      destination: 'suppliers',
      connectorRequest: work.task.kind === 'connector-request' && work.task.card
    })
  )
  expect(mocks.openConversation).not.toHaveBeenCalled()
  expect(mocks.openHome).not.toHaveBeenCalled()
})

it('keeps the browser bound to the unique verified task conversation of the active profile', () => {
  const work: PegolottiOrchestratedWork = {
    profileId: 'restaurant',
    runId: 'run_connectors',
    taskId: 'task_aa1122334455',
    dispatchId: 'ctx_0123456789ab',
    role: 'connectors',
    state: 'working',
    conversation: { sessionId: 'chat-connector', worktreeId: 'worktree-connector' },
    task: {
      kind: 'connector-request',
      card: {
        kind: 'connector-request',
        profileId: 'restaurant',
        name: 'Comptoir de recette',
        agent: 'started',
        task: { runId: 'run_connectors', taskId: 'task_aa1122334455', status: 'dispatched' }
      }
    }
  }
  expect(mergeWorldOrchestratedActors([], 'restaurant', [work])[0]?.taskBrowser).toEqual({
    profileId: 'restaurant',
    runId: 'run_connectors',
    taskId: 'task_aa1122334455',
    dispatchId: 'ctx_0123456789ab',
    sessionId: 'chat-connector',
    worktreeId: 'worktree-connector'
  })
  const alsoActive = {
    ...work,
    dispatchId: 'ctx_abcdef012345',
    conversation: { sessionId: 'other-chat', worktreeId: 'other-worktree' }
  }
  expect(
    mergeWorldOrchestratedActors([], 'restaurant', [work, alsoActive])[0]?.taskBrowser
  ).toBeUndefined()
  expect(mergeWorldOrchestratedActors([], 'autre-restaurant', [work])).toEqual([])
})

it('opens the observed worker on its own host even from the split Assistant view', () => {
  current = {
    ...factures,
    session: {
      sessionId: 'worker-metro',
      worktreeId: 'suppliers::/worker',
      hostId: 'runtime:kitchen'
    }
  }
  render(<PegolottiAgentWorld focus={{ botId: factures.botId, hostId: factures.hostId }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la conversation' }))
  expect(mocks.openConversation).toHaveBeenCalledWith({
    profileId: 'restaurant',
    sessionId: 'worker-metro',
    worktreeId: 'suppliers::/worker',
    target: { kind: 'environment', environmentId: 'kitchen' },
    displayName: 'Agent Factures'
  })
  expect(mocks.openHome).not.toHaveBeenCalled()
})

it('leads an automatic invoice batch to the corresponding supplier page', () => {
  current = { ...factures, invoiceBatchSupplierId: 'metro' }
  render(<PegolottiAgentWorld focus={{ botId: factures.botId, hostId: factures.hostId }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Suivre les factures' }))
  expect(mocks.navigate).toHaveBeenCalledWith({ destination: 'invoices', supplierId: 'metro' })
  expect(mocks.openHome).not.toHaveBeenCalled()
  expect(mocks.openConversation).not.toHaveBeenCalled()
})

it('opens the configured role screen for a renamed assistant and rejects a stale profile', () => {
  current = {
    ...factures,
    name: 'Élodie',
    state: 'idle',
    station: worldRoleStation({ pegolottiManagedRole: 'invoices' })
  }
  render(<PegolottiAgentWorld focus={{ botId: factures.botId, hostId: factures.hostId }} />)
  const station = screen.getByRole('button', { name: 'Ouvrir Factures' })
  fireEvent.click(station)
  expect(mocks.navigate).toHaveBeenCalledOnce()
  expect(mocks.navigate).toHaveBeenCalledWith({ destination: 'invoices' })
  mocks.profileId = 'other-restaurant'
  fireEvent.click(station)
  expect(mocks.navigate).toHaveBeenCalledOnce()
  expect(mocks.openConversation).not.toHaveBeenCalled()
})
