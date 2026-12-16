import {
  isPegolottiCommercialAgentTool,
  servePegolottiCommercialAgentTools
} from './pegolotti-agent-commercial-tools'
import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { ipcMain } from 'electron'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { BotNameSchema } from '../../shared/bot-types'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { getPegolottiBusinessPage } from '../../shared/pegolotti-business-modules'
import { savePegolottiProductReview } from '../bots/pegolotti-product-review-publication'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { createPegolottiAssistantInstructionsReader } from '../bots/pegolotti-assistant-instructions'
import {
  PEGOLOTTI_MCP_NAME,
  PEGOLOTTI_MCP_ROUTE,
  servePegolottiSupplierTool
} from '../bots/pegolotti-supplier-tool'
import { registerPegolottiDeclaredCommercialTools } from '../bots/pegolotti-declared-commercial-tools'
import { servePegolottiMcpHttp } from '../bots/pegolotti-supplier-mcp-http'
import { mainProcessState as state } from './main-process-state'
import {
  getPegolottiServiceForProfile,
  preparePegolottiServiceForProfile
} from './pegolotti-profile-service'
import { authorizePegolottiAgentTool } from './pegolotti-agent-tool-access'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { registerPegolottiSupplierReadAccessIpc } from './pegolotti-supplier-read-access'
import {
  startPegolottiPromotionRunForAgent,
  supplierCollectionOperationsForAgent
} from './pegolotti-supplier-agent-collection'
import { readSupplierPromotionRun } from '../pegolotti/supplier-promotion-run-view'
import { requirePegolottiMainWindow as assertMainWindow } from './pegolotti-main-window'
import { registerPegolottiPurchasingAccessIpc } from './pegolotti-purchasing-access-ipc'
import { registerPegolottiChatDraftIpc } from './pegolotti-chat-draft-ipc'
import { registerPegolottiPriceAssistantIpc } from './pegolotti-price-assistant-ipc'
import {
  pegolottiArticleReviewForAgent,
  pegolottiProductReviewForAgent
} from './pegolotti-restaurant-proposal-actions'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  consultSupplierPortal,
  registerPegolottiPortalPreviewIpc
} from './pegolotti-portal-preview-ipc'
import {
  createPegolottiAssistant,
  prepareDiscoveryAssistant,
  prepareInvoicesAssistant,
  prepareMainAssistant,
  prepareOrdersAssistant,
  prepareProductsAssistant,
  preparePurchasingAssistant,
  preparePriceWatchAssistant,
  prepareStocksAssistant,
  prepareRecipesAssistant,
  prepareSuppliersAssistant
} from './pegolotti-assistant-provisioning'
import { prepareSupplierAgent } from './pegolotti-supplier-agent-provisioning'

const assistantRequest = z.object({
  name: BotNameSchema,
  instructions: z.string().trim().min(1).max(500)
})

export function registerPegolottiAgentTools(): void {
  registerPegolottiSupplierReadAccessIpc()
  registerPegolottiPurchasingAccessIpc()
  registerPegolottiChatDraftIpc()
  registerPegolottiPriceAssistantIpc()
  registerPegolottiPortalPreviewIpc((botId, supplierId) => {
    const bot =
      state.runtime?.bots.enabled() && state.runtime.bots.list().find((entry) => entry.id === botId)
    return Boolean(bot && !bot.paused && hasPegolottiSupplierReadAccess(bot, supplierId))
  })
  ipcMain.handle('pegolotti:prepareMainAssistant', (event) => {
    assertMainWindow(event)
    return prepareMainAssistant()
  })
  const specialistAssistants = [
    ['pegolotti:prepareInvoicesAssistant', prepareInvoicesAssistant],
    ['pegolotti:prepareOrdersAssistant', prepareOrdersAssistant],
    ['pegolotti:prepareSuppliersAssistant', prepareSuppliersAssistant],
    ['pegolotti:prepareProductsAssistant', prepareProductsAssistant],
    ['pegolotti:preparePurchasingAssistant', preparePurchasingAssistant],
    ['pegolotti:prepareStocksAssistant', prepareStocksAssistant],
    ['pegolotti:prepareRecipesAssistant', prepareRecipesAssistant],
    ['pegolotti:prepareDiscoveryAssistant', prepareDiscoveryAssistant],
    ['pegolotti:preparePriceWatchAssistant', preparePriceWatchAssistant]
  ] as const
  for (const [channel, prepare] of specialistAssistants) {
    ipcMain.handle(channel, (event) => {
      assertMainWindow(event)
      const profileId = state.activeOrcaProfile?.profile.id
      if (!profileId) {
        throw new Error('Le profil Pegolotti est en cours de démarrage.')
      }
      return prepare(profileId)
    })
  }
  ipcMain.handle('pegolotti:prepareSupplierAgent', (event, supplierId: unknown) => {
    assertMainWindow(event)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      throw new Error('Le profil Pegolotti est en cours de démarrage.')
    }
    if (!isPegolottiLiveSupplierId(supplierId)) {
      throw new Error('Ce fournisseur est indisponible dans le profil actif.')
    }
    return prepareSupplierAgent(profileId, supplierId)
  })
  ipcMain.handle('pegolotti:createAssistant', (event, input: unknown) => {
    assertMainWindow(event)
    const args = assistantRequest.safeParse(input)
    if (!args.success) {
      throw new Error('Indiquez un nom et une consigne métier pour votre assistant.')
    }
    return createPegolottiAssistant({ ...args.data, role: 'custom-assistant' })
  })
  botToolRelay.registerLocalTool({
    name: PEGOLOTTI_MCP_NAME,
    credentialId: PEGOLOTTI_MCP_ROUTE,
    allows: ({ botId, folder }) => Boolean(authorizePegolottiAgentTool(botId, folder)),
    serve: async (req, res, { botId, folder }) => {
      const scope = authorizePegolottiAgentTool(botId, folder)
      const runtime = state.runtime
      if (!scope) {
        res.writeHead(403).end()
        return
      }
      const currentAgent = () => {
        const current = authorizePegolottiAgentTool(botId, folder)
        if (
          state.runtime !== runtime ||
          current?.profileId !== scope.profileId ||
          current.tools !== scope.tools
        ) {
          throw new Error('Le profil ou les droits de cet agent ont changé.')
        }
        return current
      }
      const readInstructions = createPegolottiAssistantInstructionsReader(currentAgent)
      await preparePegolottiServiceForProfile(currentAgent().profileId)
      currentAgent()
      const getService = () => getPegolottiServiceForProfile(currentAgent().profileId)
      const canReadStored = (id: PegolottiLiveSupplierId) =>
        hasPegolottiSupplierReadAccess(currentAgent().bot, id)
      const canRead = (id: PegolottiLiveSupplierId) =>
        canReadStored(id) && getService().liveSupplierIds().includes(id)
      const canReadProducts = scope.tools === 'products' ? canReadStored : canRead
      if (isPegolottiCommercialAgentTool(scope.tools)) {
        await servePegolottiCommercialAgentTools({
          req,
          res,
          scope: { tools: scope.tools, profileId: scope.profileId },
          getService,
          canRead,
          botId,
          readInstructions
        })
        return
      }
      if (scope.tools === 'conditions') {
        return servePegolottiMcpHttp(
          req,
          res,
          () => {
            const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
            registerPegolottiDeclaredCommercialTools(
              server,
              getService,
              (id) => getService().liveSupplierIds().includes(id),
              scope.profileId
            )
            return server
          },
          readInstructions
        )
      }
      await servePegolottiSupplierTool(
        req,
        res,
        scope.tools,
        getService,
        canReadProducts,
        scope.tools === 'products'
          ? (proposal) => {
              const runtime = state.runtime
              const { bot, profileId } = currentAgent()
              if (!runtime || !bot.chatSessionId) {
                throw new Error('La conversation de l’Agent Produits est indisponible.')
              }
              return savePegolottiProductReview(
                {
                  botId: bot.id,
                  chatId: bot.chatSessionId,
                  items: runtime.botItems.store(),
                  service: getPegolottiServiceForProfile(profileId),
                  canRead: canReadProducts,
                  changed: () => runtime.botItems.changed([bot.id])
                },
                proposal
              )
            }
          : undefined,
        (supplierId, signal) =>
          consultSupplierPortal({
            profileId: scope.profileId,
            botId,
            supplierId,
            supplierName: getPegolottiServiceForProfile(currentAgent().profileId).supplierName(
              supplierId
            ),
            workspaceId: folderWorkspaceKey(scope.bot.folderWorkspaceId),
            signal,
            open: (openSignal) =>
              getPegolottiServiceForProfile(currentAgent().profileId).openSupplierCataloguePreview(
                supplierId,
                openSignal
              )
          }),
        scope.tools === 'suppliers'
          ? supplierCollectionOperationsForAgent(scope.profileId, canRead)
          : undefined,
        {
          readInstructions,
          canReadActive: canRead,
          profileId: scope.profileId,
          assertAssistantViewAccess:
            scope.bot.pegolottiManagedRole === 'main-assistant'
              ? async ({ ecran, fournisseur }) => {
                  if (fournisseur && !getService().liveSupplierIds().includes(fournisseur)) {
                    throw new Error('Fournisseur indisponible dans le profil actif.')
                  }
                  const extension = getPegolottiBusinessPage(ecran).extensionId
                  if (extension) {
                    await requirePegolottiCommercialAccess(extension, scope.profileId)
                  }
                  if (currentAgent().bot.pegolottiManagedRole !== 'main-assistant') {
                    throw new Error('La conversation de l’Assistant Pegolotti a changé.')
                  }
                }
              : undefined,
          allowWrites: () => {
            const { bot } = currentAgent()
            return bot.agent === 'codex' && isPegolottiAssistantPermissionMode(bot.permissionMode)
          },
          articleReview:
            scope.tools === 'products'
              ? pegolottiArticleReviewForAgent({
                  profileId: scope.profileId,
                  botId,
                  getService,
                  canRead: canReadProducts,
                  assertCanConclude: () => {
                    const { bot } = currentAgent()
                    if (
                      bot.agent !== 'codex' ||
                      !isPegolottiAssistantPermissionMode(bot.permissionMode)
                    ) {
                      throw new Error('Le profil ou les droits de cet agent ont changé.')
                    }
                  }
                })
              : undefined,
          requireExtensionAccess: requirePegolottiCommercialAccess,
          startPromotionRun: startPegolottiPromotionRunForAgent(scope.profileId, canRead),
          productReview:
            scope.tools === 'products'
              ? pegolottiProductReviewForAgent({
                  profileId: scope.profileId,
                  botId,
                  getService,
                  canRead: canReadProducts
                })
              : undefined,
          readPromotionRun: async (supplierId, runId) => {
            const service = getService()
            return state.store
              ? await readSupplierPromotionRun(
                  state.store,
                  service,
                  scope.profileId,
                  supplierId,
                  runId
                )
              : null
          }
        }
      )
    }
  })
}
