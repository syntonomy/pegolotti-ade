// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  requestPegolottiNavigation,
  requestPegolottiSettingsDestination
} from './pegolotti-navigation-intent'
import { usePegolottiNavigation } from './use-pegolotti-navigation'

const mock = vi.hoisted(() => {
  const native = {
    activeView: 'terminal',
    activeWorktreeId: 'folder:restaurant',
    activeOrcaProfileId: 'restaurant',
    persistedUIReady: true,
    groupsByWorktree: {},
    activeGroupIdByWorktree: {},
    setActiveView: vi.fn(),
    setSidebarBody: vi.fn(),
    setSidebarOpen: vi.fn(),
    showRightSidebarFiles: vi.fn(),
    setActiveWorktree: vi.fn(),
    closeSettingsPage: vi.fn(),
    openAutomationsPage: vi.fn()
  }
  return {
    native,
    subscriptions: new Set<(next: typeof native, previous: typeof native) => void>()
  }
})

vi.mock('@/store', () => ({
  useAppStore: Object.assign(
    (select: (state: typeof mock.native) => unknown) => select(mock.native),
    {
      getState: () => mock.native,
      subscribe: (listener: (next: typeof mock.native, previous: typeof mock.native) => void) => {
        mock.subscriptions.add(listener)
        return () => mock.subscriptions.delete(listener)
      }
    }
  )
}))

vi.mock('@/lib/bot-catalog', () => ({
  readBotsEnabled: () => true,
  readBots: () => [
    { folderWorkspaceId: 'assistant' },
    { folderWorkspaceId: 'main', pegolottiManagedRole: 'main-assistant' }
  ]
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealFolderWorkspace: vi.fn()
}))
vi.mock('@/components/bots/bot-workspace', () => ({
  isBotPage: (id: string) => id === 'folder:assistant' || id === 'folder:main',
  useBotForWorkspace: (id: string | null) =>
    id === 'folder:main'
      ? { id: 'main', hostId: 'local', pegolottiManagedRole: 'main-assistant' }
      : null
}))

const registeredMissions = { listMissions: async () => [{ id: 'restaurant' }] }
const activeModules = {
  stocks: true,
  treasury: true,
  recipes: true,
  pos: true,
  preparation: true,
  'supplier-discovery': true,
  statistics: true
}

function renderOnStore(expertMode = false) {
  const navigation = renderHook(() => usePegolottiNavigation(true, expertMode, activeModules))
  act(() => navigation.result.current.navigate('store'))
  return navigation
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  mock.native.activeView = 'terminal'
  mock.native.activeWorktreeId = 'folder:restaurant'
  mock.native.activeOrcaProfileId = 'restaurant'
})

it.each(['stocks', 'treasury', 'formation'] as const)(
  'keeps %s in the Pegolotti product area in guided mode',
  (destination) => {
    vi.stubGlobal('api', { pegolotti: {} })
    const navigation = renderHook(() => usePegolottiNavigation(true, false, activeModules))

    act(() => navigation.result.current.navigate(destination))

    expect(navigation.result.current.page).toBe(destination)
    expect(navigation.result.current.workspacePageOpen).toBe(false)
  }
)

it.each([false, true])(
  'keeps chat in its business context through view changes and releases it on page change (Expert=%s)',
  (expertMode) => {
    vi.stubGlobal('api', { pegolotti: {} })
    const navigation = renderHook(() => usePegolottiNavigation(true, expertMode))
    act(() => navigation.result.current.navigate('orders'))
    act(() => {
      const previous = { ...mock.native }
      mock.native.activeWorktreeId = 'folder:assistant'
      for (const notify of mock.subscriptions) {
        notify(mock.native, previous)
      }
      navigation.result.current.openBusinessAssistant()
    })
    expect(navigation.result.current.page).toBe('orders')
    expect(navigation.result.current.businessAssistantOpen).toBe(true)

    act(() => navigation.result.current.setWorldOpen(true))
    expect(navigation.result.current.worldOpen).toBe(true)
    expect(navigation.result.current.page).toBe('orders')
    expect(navigation.result.current.businessAssistantOpen).toBe(true)

    act(() => navigation.result.current.closeBusinessAssistant())
    expect(navigation.result.current.worldOpen).toBe(true)
    expect(navigation.result.current.businessAssistantOpen).toBe(false)
    act(() => navigation.result.current.openBusinessAssistant())
    expect(navigation.result.current.businessAssistantOpen).toBe(true)
    expect(mock.native.activeWorktreeId).toBe('folder:assistant')

    act(() => navigation.result.current.navigate('prices'))
    expect(navigation.result.current.worldOpen).toBe(false)
    expect(navigation.result.current.page).toBe('prices')
    expect(navigation.result.current.businessAssistantOpen).toBe(false)

    act(() => {
      requestPegolottiNavigation({
        destination: 'catalogue',
        supplierId: 'bullays',
        productId: 'sku'
      })
    })
    expect(navigation.result.current.page).toBe('catalogue')
    expect(navigation.result.current.supplierFocus).toMatchObject({ productId: 'sku' })
    expect(navigation.result.current.businessAssistantOpen).toBe(false)

    act(() => {
      const previous = { ...mock.native }
      mock.native.activeWorktreeId = 'folder:restaurant'
      for (const notify of mock.subscriptions) {
        notify(mock.native, previous)
      }
    })
    expect(navigation.result.current.businessAssistantOpen).toBe(false)
  }
)

it('keeps the principal conversation on its own page while opening an exact business view', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  mock.native.activeWorktreeId = 'folder:main'
  const navigation = renderHook(() => usePegolottiNavigation(true, false))
  expect(navigation.result.current.mainAssistantPageOpen).toBe(true)
  act(() => navigation.result.current.navigate('suppliers'))
  expect(navigation.result.current.page).toBe('suppliers')
  act(() => navigation.result.current.navigate('assistant'))
  expect(navigation.result.current.businessAssistantOpen).toBe(false)
  expect(navigation.result.current.mainAssistantPageOpen).toBe(true)
  const target = { destination: 'catalogue', supplierId: 'bullays', productId: 'sku' } as const
  act(() => {
    requestPegolottiNavigation(target)
    navigation.result.current.setWorldOpen(true)
  })
  expect(navigation.result.current.assistantWorkArea).toMatchObject({
    surface: 'catalogue',
    supplierFocus: target,
    worldOpen: true
  })
  act(() => navigation.result.current.navigate('assistant'))
  expect(navigation.result.current.mainAssistantPageOpen).toBe(true)
  expect(navigation.result.current.page).toBeNull()
  expect(navigation.result.current.assistantWorkArea?.supplierFocus).toEqual(target)
  expect(mock.native.activeWorktreeId).toBe('folder:main')
})

it('sends a deactivated module and subsequent deep links to native Extensions', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderHook(
    ({ stocks, statistics }) =>
      usePegolottiNavigation(true, false, {
        stocks,
        treasury: true,
        recipes: false,
        pos: false,
        preparation: true,
        'supplier-discovery': false,
        statistics
      }),
    { initialProps: { stocks: true, statistics: true } }
  )

  act(() => navigation.result.current.navigate('stocks'))
  expect(navigation.result.current.page).toBe('stocks')

  navigation.rerender({ stocks: false, statistics: true })
  expect(navigation.result.current.page).toBe('extensions')

  act(() => navigation.result.current.navigate('treasury'))
  expect(navigation.result.current.page).toBe('treasury')
  act(() => {
    requestPegolottiNavigation({ destination: 'stocks' })
  })
  expect(navigation.result.current.page).toBe('extensions')

  navigation.rerender({ stocks: true, statistics: true })
  expect(navigation.result.current.page).toBe('extensions')
  act(() => navigation.result.current.navigate('stocks'))
  expect(navigation.result.current.page).toBe('stocks')

  act(() => navigation.result.current.navigate('statistics'))
  expect(navigation.result.current.page).toBe('statistics')
  navigation.rerender({ stocks: true, statistics: false })
  expect(navigation.result.current.page).toBe('extensions')
})

it.each([false, true])(
  'routes mobile settings to the existing connections screen in Expert=%s',
  (expertMode) => {
    vi.stubGlobal('api', { pegolotti: {} })
    const navigation = renderHook(() => usePegolottiNavigation(true, expertMode))

    act(() => {
      expect(requestPegolottiSettingsDestination('mobile')).toBe(true)
    })
    expect(navigation.result.current.page).toBe('connections')
    expect(navigation.result.current.mobileFocusRequest).toBe(1)

    act(() => navigation.result.current.navigate('mobile'))
    expect(navigation.result.current.page).toBe('connections')
    expect(navigation.result.current.mobileFocusRequest).toBe(2)
  }
)

it('opens the native schedules when leaving Settings for Automations', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  mock.native.activeView = 'settings'
  mock.native.openAutomationsPage.mockImplementationOnce(() => {
    mock.native.activeView = 'automations'
  })
  const navigation = renderHook(() => usePegolottiNavigation(true, false))
  act(() => {
    expect(requestPegolottiNavigation({ destination: 'automations' })).toBe(true)
  })
  expect(mock.native.closeSettingsPage).toHaveBeenCalled()
  expect(navigation.result.current.page).toBeNull()
})

it('reveals the current workspace when an explicit selection leaves the native state unchanged', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderHook(() => usePegolottiNavigation(true, true))
  act(() => navigation.result.current.navigate('prices'))

  act(() => {
    expect(requestPegolottiNavigation({ destination: 'workspaces' })).toBe(true)
  })

  expect(navigation.result.current.page).toBeNull()
  expect(mock.native.activeWorktreeId).toBe('folder:restaurant')
})

it.each([false, true])(
  'reveals a native chat only in its confirmed profile and workspace (Expert=%s)',
  (expertMode) => {
    vi.stubGlobal('api', { pegolotti: {} })
    const navigation = renderOnStore(expertMode)
    act(() => {
      requestPegolottiNavigation({
        destination: 'active-conversation',
        profileId: 'previous-profile',
        worktreeId: 'folder:restaurant',
        surface: 'recipes'
      })
      requestPegolottiNavigation({
        destination: 'active-conversation',
        profileId: 'restaurant',
        worktreeId: 'folder:other-agent',
        surface: 'recipes'
      })
    })
    expect(navigation.result.current.page).toBe('store')
    expect(navigation.result.current.businessAssistantOpen).toBe(false)

    act(() => {
      requestPegolottiNavigation({
        destination: 'active-conversation',
        profileId: 'restaurant',
        worktreeId: 'folder:restaurant'
      })
    })
    expect(navigation.result.current.page).toBe('store')
    expect(navigation.result.current.businessAssistantOpen).toBe(true)

    act(() => {
      requestPegolottiNavigation({
        destination: 'active-conversation',
        profileId: 'restaurant',
        worktreeId: 'folder:restaurant',
        surface: 'recipes'
      })
    })
    expect(navigation.result.current.page).toBe('recipes')
    expect(navigation.result.current.businessAssistantOpen).toBe(true)
  }
)

it('returns to the Pegolotti page from which the extensions shortcut opened', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderHook(() => usePegolottiNavigation(true, false))
  act(() => navigation.result.current.navigate('connections'))

  act(() => {
    requestPegolottiNavigation({ destination: 'extensions', toggle: true })
  })
  expect(navigation.result.current.page).toBe('extensions')

  act(() => {
    requestPegolottiNavigation({ destination: 'extensions', toggle: true })
  })
  expect(navigation.result.current.page).toBe('connections')
})

it.each([false, true])('only opens a price proof in its active profile (Expert=%s)', (expert) => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore(expert)
  const priceFocus = {
    profileId: 'restaurant',
    supplierId: 'metro' as const,
    reference: 'M-17',
    revision: 12
  }
  const source = { destination: 'prices' as const, supplierId: 'metro' as const }
  act(() => {
    expect(
      requestPegolottiNavigation({ ...source, priceFocus: { ...priceFocus, profileId: 'other' } })
    ).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  act(() => {
    expect(requestPegolottiNavigation({ ...source, priceFocus })).toBe(true)
  })
  expect(navigation.result.current.page).toBe('prices')
  expect(navigation.result.current.supplierFocus).toEqual({ ...source, priceFocus })
})

it('opens the requested purchase receipt only for its active restaurant', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore()
  const basketReceipt = {
    profileId: 'restaurant',
    receiptId: '297209a2-ae77-442d-af77-880be8e16219'
  }
  act(() => {
    expect(
      requestPegolottiNavigation({
        destination: 'store',
        basketReceipt: { ...basketReceipt, profileId: 'previous-profile' }
      })
    ).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  act(() => {
    expect(requestPegolottiNavigation({ destination: 'store', basketReceipt })).toBe(true)
  })
  expect(navigation.result.current.page).toBe('preparation')
  expect(navigation.result.current.basketReceipt).toEqual(basketReceipt)
})

it('reopens the exact connector request in its restaurant', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore()
  const connectorRequest = {
    kind: 'connector-request',
    profileId: 'restaurant',
    name: 'Comptoir de recette',
    agent: 'started',
    task: { runId: 'run-native', taskId: 'task_83b24f6e701b', status: 'dispatched' }
  } as const
  act(() => {
    expect(
      requestPegolottiNavigation({
        destination: 'suppliers',
        connectorRequest: { ...connectorRequest, profileId: 'another-profile' }
      })
    ).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  const target = { destination: 'suppliers', connectorRequest } as const
  act(() => {
    expect(requestPegolottiNavigation(target)).toBe(true)
  })
  expect(navigation.result.current.page).toBe('suppliers')
  expect(navigation.result.current.supplierFocus).toEqual(target)
})

it('focuses a supplier connection only in its active restaurant', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore()
  const target = {
    destination: 'suppliers',
    supplierId: 'metro',
    connectionFocus: { profileId: 'restaurant' }
  } as const
  act(() => {
    expect(
      requestPegolottiNavigation({
        ...target,
        connectionFocus: { profileId: 'previous-profile' }
      })
    ).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  act(() => {
    expect(requestPegolottiNavigation(target)).toBe(true)
  })
  expect(navigation.result.current.supplierFocus).toEqual(target)
})

it('opens imports only for a supplier in its active restaurant', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore()
  const target = {
    destination: 'suppliers',
    supplierId: 'metro',
    importsFocus: { profileId: 'restaurant' }
  } as const
  act(() => {
    expect(
      requestPegolottiNavigation({ ...target, importsFocus: { profileId: 'previous-profile' } })
    ).toBe(false)
    expect(requestPegolottiNavigation({ ...target, supplierId: undefined })).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  act(() => {
    expect(requestPegolottiNavigation(target)).toBe(true)
  })
  expect(navigation.result.current.page).toBe('suppliers')
  expect(navigation.result.current.supplierFocus).toEqual(target)
})

it('opens a draft proposal only in the restaurant that produced it', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore()
  const basketDraftChange = {
    kind: 'basket-draft-change' as const,
    profileId: 'restaurant',
    revision: 'draft-a',
    productId: 'farine',
    productName: 'Farine locale',
    unit: 'kg' as const,
    previousQuantity: 10,
    previousMaximumQuantity: 10,
    quantity: 15,
    maximumQuantity: 15
  }
  act(() => {
    expect(
      requestPegolottiNavigation({
        destination: 'store',
        basketDraftChange: { ...basketDraftChange, profileId: 'previous-profile' }
      })
    ).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  act(() => {
    expect(requestPegolottiNavigation({ destination: 'store', basketDraftChange })).toBe(true)
  })
  expect(navigation.result.current.page).toBe('preparation')
  expect(navigation.result.current.basketDraftChange).toEqual(basketDraftChange)
})

it('opens an exact store article without a proposal only for its active profile', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore()
  act(() => {
    expect(
      requestPegolottiNavigation({
        destination: 'store',
        focus: { profileId: 'previous-profile', productId: 'flour-by-exact-id' }
      })
    ).toBe(false)
  })
  expect(navigation.result.current.page).toBe('store')
  act(() => {
    expect(
      requestPegolottiNavigation({
        destination: 'store',
        focus: { profileId: 'restaurant', productId: 'flour-by-exact-id' }
      })
    ).toBe(true)
  })
  expect(navigation.result.current.page).toBe('store')
  expect(navigation.result.current.storeFocus).toEqual({
    profileId: 'restaurant',
    productId: 'flour-by-exact-id'
  })
})

it('returns to a product view when revealing a conversation from missions', () => {
  vi.stubGlobal('api', { pegolotti: registeredMissions })
  const navigation = renderHook(() => usePegolottiNavigation(true, false))
  act(() => navigation.result.current.navigate('prices'))

  act(() => {
    requestPegolottiNavigation({ destination: 'workspaces' })
  })
  expect(navigation.result.current.page).toBeNull()
  expect(navigation.result.current.workspacePageOpen).toBe(true)

  act(() => navigation.result.current.openBusinessAssistant())
  expect(navigation.result.current.page).toBe('store')
  expect(navigation.result.current.businessAssistantOpen).toBe(true)
})

it('keeps the workbench open after leaving Expert mode', () => {
  vi.stubGlobal('api', { pegolotti: registeredMissions })
  const navigation = renderHook(({ expertMode }) => usePegolottiNavigation(true, expertMode), {
    initialProps: { expertMode: true }
  })
  act(() => navigation.result.current.navigate('workspaces'))
  expect(navigation.result.current.page).toBeNull()

  navigation.rerender({ expertMode: false })
  expect(navigation.result.current.page).toBeNull()
  expect(navigation.result.current.workspacePageOpen).toBe(true)
})

it('keeps a product screen available when a technical route replaces the guided workbench', () => {
  vi.stubGlobal('api', { pegolotti: registeredMissions })
  const navigation = renderHook(() => usePegolottiNavigation(true, false))
  act(() => navigation.result.current.navigate('workspaces'))
  expect(navigation.result.current.workspacePageOpen).toBe(true)

  mock.native.activeView = 'tasks'
  navigation.rerender()
  expect(navigation.result.current.workspacePageOpen).toBe(false)
  expect(navigation.result.current.page).toBe('store')
})

it('keeps the same assistant workspace when showing advanced controls', () => {
  vi.stubGlobal('api', { pegolotti: registeredMissions })
  const navigation = renderHook(({ expertMode }) => usePegolottiNavigation(true, expertMode), {
    initialProps: { expertMode: false }
  })
  act(() => navigation.result.current.navigate('store'))
  act(() => navigation.result.current.openBusinessAssistant())

  navigation.rerender({ expertMode: true })
  expect(navigation.result.current.businessAssistantOpen).toBe(true)
  expect(navigation.result.current.page).toBe('store')
})

it('clears the conversation and shared-world selection on profile change', () => {
  vi.stubGlobal('api', { pegolotti: {} })
  const navigation = renderOnStore(true)
  act(() => navigation.result.current.openBusinessAssistant())
  act(() => navigation.result.current.setWorldOpen(true))
  act(() => {
    const previous = { ...mock.native }
    mock.native.activeOrcaProfileId = 'other-profile'
    for (const listener of mock.subscriptions) {
      listener(mock.native, previous)
    }
  })

  expect(navigation.result.current.mainAssistantPageOpen).toBe(true)
  expect(navigation.result.current.worldOpen).toBe(false)
  expect(navigation.result.current.businessAssistantOpen).toBe(false)
})
