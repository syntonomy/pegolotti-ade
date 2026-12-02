import { afterEach, expect, it, vi } from 'vitest'
import { RestaurantMenuReadError } from '../pegolotti/restaurant-menu-source'
import { registerPegolottiRestaurantMenuIpc } from './pegolotti-restaurant-menu-ipc'

const fixture = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
  const bot = {
    id: 'recipes-agent',
    hostId: 'local',
    pegolottiManagedRole: 'recipes',
    agent: 'codex',
    permissionMode: 'ask'
  }
  return {
    handlers,
    bot,
    state: { runtime: { bots: { list: () => [bot] } } },
    readConnector: vi.fn(),
    stage: vi.fn((menu) => menu),
    preview: vi.fn(),
    saveImport: vi.fn(),
    beginAgentImport: vi.fn(() => 'native-import'),
    cancelAgentImport: vi.fn(),
    notify: vi.fn(),
    prepare: vi.fn(async () => bot),
    ensure: vi.fn(async () => 'native-recipes-session'),
    sendToSession: vi.fn(),
    registerContext: vi.fn()
  }
})

vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: never) => fixture.handlers.set(name, handler) }
}))
vi.mock('../pegolotti/restaurant-menu-browser', () => ({
  RestaurantMenuBrowser: class {
    close() {}
    readConnector = fixture.readConnector
  }
}))
vi.mock('./main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('./pegolotti-main-window', () => ({
  requirePegolottiActiveProfile: () => 'restaurant',
  requirePegolottiMainWindow: () => undefined
}))
vi.mock('./pegolotti-commercial-extension-access', () => ({
  requirePegolottiCommercialAccess: async () => () => undefined
}))
vi.mock('./pegolotti-assistant-provisioning', () => ({ prepareRecipesAssistant: fixture.prepare }))
vi.mock('../bots/bot-chat-session', () => ({
  runtimeBotChats: () => fixture,
  startBotSession: fixture.ensure
}))
vi.mock('../bots/bot-automation-sessions', () => ({ chatThatTookIt: () => undefined }))
vi.mock('../bots/pegolotti-chat-draft-context', () => ({
  pegolottiChatDraftContexts: { register: fixture.registerContext }
}))
vi.mock('./pegolotti-restaurant-menu-events', () => ({
  publishPegolottiRestaurantMenuSaved: fixture.notify
}))

const url = 'https://www.ubereats.com/fr/store/cheezy/Iqk3kldyRJuBt5TF339Cfg'

function startImport(link: string) {
  registerPegolottiRestaurantMenuIpc(vi.fn().mockReturnValue({ restaurantMenu: fixture }))
  return fixture.handlers.get('pegolotti:restaurantMenu:startImport')?.(
    {},
    {
      profileId: 'restaurant',
      url: link
    }
  )
}

afterEach(() => {
  vi.clearAllMocks()
  fixture.preview.mockReset()
  fixture.readConnector.mockReset()
  fixture.sendToSession.mockReset()
})

it('imports the canonical link without creating or messaging an agent when the connector succeeds', async () => {
  const menu = { id: 'staged-menu' }
  fixture.readConnector.mockResolvedValueOnce(menu)
  fixture.saveImport.mockReturnValueOnce({ menu })
  expect(await startImport(`${url}?srsltid=tracking`)).toEqual({ status: 'imported', menu })
  expect(fixture.readConnector).toHaveBeenCalledWith('restaurant', {
    platform: 'uber-eats',
    url,
    slug: 'cheezy'
  })
  expect(fixture.preview).not.toHaveBeenCalled()
  expect(fixture.saveImport).toHaveBeenCalledWith(menu.id, expect.any(Function))
  expect(fixture.notify).toHaveBeenCalledWith('restaurant', menu.id)
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.sendToSession).not.toHaveBeenCalled()
})

it('delegates a public read restriction to the exact recipes chat and preserves the cause if it cannot send', async () => {
  const restricted = new RestaurantMenuReadError(
    'access-restricted',
    'Lecture automatique limitée.'
  )
  fixture.readConnector.mockRejectedValue(restricted)
  fixture.preview.mockRejectedValue(restricted)
  expect(await startImport(url)).toEqual({
    status: 'agent',
    bot: { ...fixture.bot, chatSessionId: 'native-recipes-session' }
  })
  expect(fixture.sendToSession).toHaveBeenCalledWith(
    'recipes-agent',
    'native-recipes-session',
    `Importe la carte Uber Eats de mon restaurant depuis ${url}.`,
    undefined,
    undefined,
    expect.any(Function)
  )
  expect(fixture.registerContext).toHaveBeenCalledWith(
    expect.objectContaining({ context: expect.stringContaining('pegolotti-importer-uber-eats') })
  )
  expect(fixture.beginAgentImport).toHaveBeenCalledWith(
    url,
    { botId: 'recipes-agent', sessionId: 'native-recipes-session' },
    expect.any(Function)
  )
  expect(fixture.cancelAgentImport).not.toHaveBeenCalled()
  fixture.sendToSession.mockRejectedValueOnce(new Error('Codex unavailable'))
  expect(await startImport(url)).toEqual({
    status: 'unavailable',
    message: 'Lecture automatique limitée.'
  })
  expect(fixture.cancelAgentImport).toHaveBeenCalledWith('native-import')
})

it('asks for setup only when the native connector identifies the missing delivery address', async () => {
  fixture.readConnector.mockRejectedValueOnce(
    new RestaurantMenuReadError('delivery-context-required', 'Choisis une adresse de livraison.')
  )
  expect(await startImport(url)).toEqual({
    status: 'setup-required',
    url,
    message: 'Choisis une adresse de livraison.'
  })
  expect(fixture.preview).not.toHaveBeenCalled()
  expect(fixture.prepare).not.toHaveBeenCalled()
})
