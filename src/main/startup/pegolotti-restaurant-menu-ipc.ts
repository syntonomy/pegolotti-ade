import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL,
  pegolottiMenuProfileId,
  pegolottiMenuSaveRequest,
  pegolottiMenuSourceRequest,
  type PegolottiRestaurantMenuImportStart
} from '../../shared/pegolotti-restaurant-menu'
import { chatThatTookIt } from '../bots/bot-automation-sessions'
import { runtimeBotChats, startBotSession } from '../bots/bot-chat-session'
import { pegolottiChatDraftContexts } from '../bots/pegolotti-chat-draft-context'
import type { PegolottiService } from '../pegolotti'
import { RestaurantMenuReadError, restaurantMenuSource } from '../pegolotti/restaurant-menu-source'
import { mainProcessState as state } from './main-process-state'
import { prepareRecipesAssistant } from './pegolotti-assistant-provisioning'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import { publishPegolottiRestaurantMenuSaved } from './pegolotti-restaurant-menu-events'
import {
  readNativeRestaurantMenu,
  restaurantMenuBrowser as menuBrowser
} from './pegolotti-restaurant-menu-native-reader'

export function closePegolottiRestaurantMenuSource(): void {
  menuBrowser.close()
}

export function registerPegolottiRestaurantMenuIpc(
  readService: (event: IpcMainInvokeEvent, start: false) => PegolottiService
): void {
  async function withMenu<T>(
    event: IpcMainInvokeEvent,
    profileId: string,
    run: (menu: PegolottiService['restaurantMenu'], assertCurrent: () => void) => Promise<T> | T
  ): Promise<T> {
    requirePegolottiMainWindow(event)
    if (requirePegolottiActiveProfile() !== profileId) {
      throw new Error('Le profil Pegolotti a changé.')
    }
    const assertAccess = await requirePegolottiCommercialAccess('recipes', profileId)
    function assertCurrent() {
      requirePegolottiMainWindow(event)
      if (requirePegolottiActiveProfile() !== profileId) {
        throw new Error('Le profil Pegolotti a changé.')
      }
      assertAccess()
    }
    assertCurrent()
    const service = readService(event, false)
    const result = await run(service.restaurantMenu, assertCurrent)
    assertCurrent()
    return result
  }

  ipcMain.handle('pegolotti:restaurantMenu:list', (event, input: unknown) =>
    withMenu(event, pegolottiMenuProfileId.parse(input), (menu) => menu.list())
  )
  ipcMain.handle('pegolotti:restaurantMenu:openSource', (event, input: unknown) => {
    const { profileId, url } = pegolottiMenuSourceRequest.parse(input)
    return withMenu(event, profileId, () => menuBrowser.open(profileId, restaurantMenuSource(url)))
  })
  ipcMain.handle('pegolotti:restaurantMenu:startImport', (event, input: unknown) => {
    const { profileId, url } = pegolottiMenuSourceRequest.parse(input)
    return withMenu<PegolottiRestaurantMenuImportStart>(
      event,
      profileId,
      async (menu, assertCurrent) => {
        let source: ReturnType<typeof restaurantMenuSource>
        try {
          source = restaurantMenuSource(url)
        } catch {
          return { status: 'invalid-link' }
        }
        let failure: RestaurantMenuReadError
        try {
          const preview = await readNativeRestaurantMenu(profileId, source, menu, assertCurrent)
          const saved = await menu.saveImport(preview.id, assertCurrent)
          menuBrowser.close()
          publishPegolottiRestaurantMenuSaved(profileId, saved.menu.id)
          return { status: 'imported', ...saved }
        } catch (error) {
          assertCurrent()
          if (!(error instanceof RestaurantMenuReadError)) {
            throw error
          }
          if (error.code === 'delivery-context-required') {
            return { status: 'setup-required', url: source.url, message: error.message }
          }
          failure = error
        }
        let importId: string | undefined
        try {
          const { runtime } = state
          if (!runtime) {
            return { status: 'unavailable', message: failure.message }
          }
          const bot = await prepareRecipesAssistant(profileId)
          const assertAgent = () => {
            assertCurrent()
            const current = runtime.bots.list().find(({ id }) => id === bot.id)
            if (
              state.runtime !== runtime ||
              current?.pegolottiManagedRole !== 'recipes' ||
              current.paused ||
              current.agent !== 'codex' ||
              !isPegolottiAssistantPermissionMode(current.permissionMode) ||
              current.hostId !== LOCAL_EXECUTION_HOST_ID
            ) {
              throw new Error('L’Agent Recettes a changé ou est indisponible.')
            }
          }
          assertAgent()
          const chats = runtimeBotChats(runtime)
          const sessionId = await startBotSession(runtime, bot)
          assertAgent()
          const platform = source.platform === 'uber-eats' ? 'Uber Eats' : 'Deliveroo'
          const skill = `pegolotti-importer-${source.platform}`
          const text = `Importe la carte ${platform} de mon restaurant depuis ${source.url}.`
          importId = await menu.beginAgentImport(
            source.url,
            { botId: bot.id, sessionId },
            assertAgent
          )
          pegolottiChatDraftContexts.register({
            sessionId,
            text,
            context: `Carte exacte demandée dans Ma carte : ${source.url}. Le connecteur a déjà essayé de la lire. Applique le skill ${skill}. Consulte la page publique exacte et transmets les données réellement publiées avec l’outil natif ${PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL}. Suis le résultat de l’outil pour savoir si la carte s’affiche dans Ma carte. Accompagne le widget d’une phrase courte et signale une lecture partielle si nécessaire. En cas d’échec, indique simplement ce qui est bloqué. Garde les détails techniques dans le résultat de l’outil.`,
            isCurrent: () => {
              try {
                assertAgent()
                return true
              } catch {
                return false
              }
            }
          })
          chatThatTookIt(
            await chats.sendToSession(bot.id, sessionId, text, undefined, undefined, assertAgent)
          )
          assertAgent()
          return { status: 'agent', bot: { ...bot, chatSessionId: sessionId } }
        } catch {
          if (importId) {
            await menu.cancelAgentImport(importId)
          }
          assertCurrent()
          return { status: 'unavailable', message: failure.message }
        }
      }
    )
  })
  ipcMain.handle('pegolotti:restaurantMenu:save', (event, input: unknown) => {
    const { profileId, previewId } = pegolottiMenuSaveRequest.parse(input)
    return withMenu(event, profileId, async (menu, assertCurrent) => {
      const saved = await menu.save(previewId, assertCurrent)
      menuBrowser.close()
      publishPegolottiRestaurantMenuSaved(profileId, saved.id)
      return saved
    })
  })
}
