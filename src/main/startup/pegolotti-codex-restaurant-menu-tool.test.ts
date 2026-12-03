import { expect, it, vi } from 'vitest'
import { PEGOLOTTI_RECIPES_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL } from '../../shared/pegolotti-restaurant-menu'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../bots/bot.test-fixture'
import { dynamicToolCallItem } from '../codex/structured/items/codex-structured-tool-item-translation'
import { initializeRestaurantMenu, RestaurantMenuStore } from '../pegolotti/restaurant-menu-store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import Database from '../sqlite/sync-database'
import { pegolottiCodexRestaurantMenuTool } from './pegolotti-codex-restaurant-menu-tool'

const fixtures = vi.hoisted(() => {
  const runtime = { bots: { list: vi.fn() } }
  return {
    runtime,
    state: { activeOrcaProfile: { profile: { id: 'restaurant' } }, runtime },
    lookup: vi.fn(),
    getService: vi.fn(),
    notify: vi.fn()
  }
})
const host = { deps: { store: { getRecord: fixtures.lookup } } }

vi.mock('./main-process-state', () => ({ mainProcessState: fixtures.state }))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: fixtures.getService
}))
vi.mock('./pegolotti-commercial-extension-access', () => ({
  requirePegolottiCommercialAccess: async () => () => undefined
}))
vi.mock('./pegolotti-restaurant-menu-events', () => ({
  publishPegolottiRestaurantMenuSaved: fixtures.notify
}))
vi.mock('./pegolotti-restaurant-menu-native-reader', () => ({
  readNativeRestaurantMenu: vi.fn()
}))

it('only completes the form request in the same native chat and publishes the saved card', async () => {
  const db = new Database(':memory:')
  try {
    initializeRestaurantMenu(db)
    const restaurantMenu = new RestaurantMenuStore((work) => work(db))
    const service = { restaurantMenu }
    const bot = makeTestBot({
      id: 'agent-recettes',
      folderWorkspaceId: 'recettes',
      pegolottiManagedRole: 'recipes',
      templateId: PEGOLOTTI_RECIPES_TEMPLATE
    })
    const origin = {
      sessionId: 'native-import',
      workspaceId: folderWorkspaceKey('recettes'),
      fence: 3
    }
    const owner = { botId: bot.id, sessionId: origin.sessionId }
    const url = 'https://www.ubereats.com/fr/store/cheezy/Iqk3kldyRJuBt5TF339Cfg'
    const resolver = pegolottiCodexRestaurantMenuTool(
      fixtures.runtime as unknown as OrcaRuntimeService
    )
    fixtures.runtime.bots.list.mockReturnValue([bot])
    fixtures.getService.mockReturnValue(service)
    fixtures.lookup.mockReturnValue({
      location: { workspaceId: origin.workspaceId },
      lease: {
        runtimeFence: origin.fence,
        claimStatus: 'live',
        handoffStage: null,
        unreconciled: false,
        ownerProcess: { pid: 100 }
      }
    })
    expect(resolver({ ...origin, workspaceId: 'unrelated' })).toBeUndefined()
    const tool = resolver(origin)!
    const call = {
      ...origin,
      acquisitionGeneration: 'generation',
      threadId: 'thread-id',
      turnId: 'turn-id',
      callId: 'call-id',
      signal: new AbortController().signal,
      arguments: {
        url,
        observations: {
          sourceUrl: url,
          name: 'Cheezy',
          categories: [{ name: 'Menus', items: [{ name: 'Burger' }] }]
        }
      }
    }
    expect((await tool.invoke(call)).success).toBe(false)
    restaurantMenu.beginAgentImport(url, owner, () => undefined)
    expect((await tool.invoke({ ...call, sessionId: 'unrelated' })).success).toBe(false)
    expect(
      (
        await tool.invoke({
          ...call,
          arguments: { ...call.arguments, url: url.replace('/cheezy/', '/autre/') }
        })
      ).success
    ).toBe(false)
    expect(restaurantMenu.list()).toEqual([])
    const result = await tool.invoke(call)
    expect(result.success, result.text).toBe(true)
    expect(restaurantMenu.list().map(({ restaurantName }) => restaurantName)).toEqual(['Cheezy'])
    expect(fixtures.notify).toHaveBeenCalledWith('restaurant', restaurantMenu.list()[0]?.id)
    expect(
      dynamicToolCallItem(
        {
          type: 'dynamicToolCall',
          id: 'call-id',
          status: 'completed',
          tool: PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL,
          arguments: call.arguments,
          success: true
        },
        result.text
      ).body
    ).toMatchObject({
      pegolottiSupplierResult: { kind: 'restaurant-menu-import', url, itemCount: 1, saved: true }
    })
    expect((await tool.invoke(call)).success).toBe(false)
  } finally {
    db.close()
  }
})
