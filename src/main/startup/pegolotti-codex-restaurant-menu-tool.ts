import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { findPegolottiRecipesAssistant } from '../../shared/bots/pegolotti-recipes-role'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL,
  pegolottiMenuReadRequest,
  type PegolottiRestaurantMenuSourceCard
} from '../../shared/pegolotti-restaurant-menu'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  observedRestaurantMenu,
  restaurantMenuImportCard
} from '../bots/pegolotti-restaurant-menu-tools'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { RestaurantMenuReadError, restaurantMenuSource } from '../pegolotti/restaurant-menu-source'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { publishPegolottiRestaurantMenuSaved } from './pegolotti-restaurant-menu-events'
import { readNativeRestaurantMenu } from './pegolotti-restaurant-menu-native-reader'

const descriptor = {
  name: PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.restaurant.menu.tool.fa92a5458a',
      'Complete only the import started from My Menu in this conversation. Provide the requested link, with observations from that same public page if needed. The data actually read then appears in My Menu.'
    )
  },
  inputSchema: z.toJSONSchema(pegolottiMenuReadRequest)
}

const refused = {
  success: false,
  text: 'Relance l’import avec le lien exact du restaurant dans Ma carte.'
}

export function pegolottiCodexRestaurantMenuTool(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const profileId = state.activeOrcaProfile?.profile.id
    const currentBot = () => {
      if (
        !profileId ||
        state.runtime !== runtime ||
        state.activeOrcaProfile?.profile.id !== profileId
      ) {
        return undefined
      }
      const bot = findPegolottiRecipesAssistant(runtime.bots.list())
      return bot &&
        !bot.paused &&
        bot.agent === 'codex' &&
        bot.hostId === LOCAL_EXECUTION_HOST_ID &&
        isPegolottiAssistantPermissionMode(bot.permissionMode) &&
        folderWorkspaceKey(bot.folderWorkspaceId) === origin.workspaceId
        ? bot
        : undefined
    }
    const bot = currentBot()
    if (!bot || !profileId) {
      return undefined
    }
    return {
      descriptor,
      async invoke(call) {
        const input = pegolottiMenuReadRequest.safeParse(call.arguments).data
        const host = getStructuredAgentSessionHost()
        const isCurrent = () => {
          const record = host?.deps.store.getRecord(origin.sessionId)
          return (
            !call.signal.aborted &&
            call.sessionId === origin.sessionId &&
            call.workspaceId === origin.workspaceId &&
            call.fence === origin.fence &&
            currentBot()?.id === bot.id &&
            host === getStructuredAgentSessionHost() &&
            record?.location.workspaceId === origin.workspaceId &&
            record.lease.runtimeFence === origin.fence &&
            agentSessionLeaseAdmitsWriter(record.lease)
          )
        }
        if (!input || !isCurrent()) {
          return refused
        }
        try {
          const source = restaurantMenuSource(input.url)
          const assertAccess = await requirePegolottiCommercialAccess('recipes', profileId)
          const menu = getPegolottiServiceForProfile(profileId).restaurantMenu
          const assertCurrent = () => {
            assertAccess()
            if (!isCurrent() || menu !== getPegolottiServiceForProfile(profileId).restaurantMenu) {
              throw new Error('Le profil Pegolotti a changé.')
            }
          }
          assertCurrent()
          const authorizationId = await menu.pendingAgentImport(source.url, {
            botId: bot.id,
            sessionId: origin.sessionId
          })
          if (!authorizationId) {
            return refused
          }
          let preview
          try {
            preview = input.observations
              ? await menu.stage(observedRestaurantMenu(source, input.observations))
              : await readNativeRestaurantMenu(profileId, source, menu, assertCurrent)
          } catch (error) {
            assertCurrent()
            if (!(error instanceof RestaurantMenuReadError)) {
              throw error
            }
            const card: PegolottiRestaurantMenuSourceCard = {
              kind: 'restaurant-menu-source',
              profileId,
              url: input.url,
              reason: error.code
            }
            return {
              success: true,
              text: JSON.stringify({
                status: 'source',
                message: error.message,
                instruction:
                  error.code === 'delivery-context-required'
                    ? 'Propose l’ouverture de la page pour que la personne choisisse l’adresse de livraison.'
                    : 'Lis la page publique exacte ou propose de l’ouvrir dans le chat.',
                card
              })
            }
          }
          const saved = await menu.completeAgentImport(preview.id, authorizationId, assertCurrent)
          if (!saved) {
            return refused
          }
          publishPegolottiRestaurantMenuSaved(profileId, saved.menu.id)
          return {
            success: true,
            text: JSON.stringify({
              status: 'imported',
              ...(saved.kept && { kept: true }),
              card: {
                ...restaurantMenuImportCard(saved.menu, profileId, input.url),
                saved: true,
                ...(saved.kept && { kept: true })
              }
            })
          }
        } catch {
          return refused
        }
      }
    }
  }
}
