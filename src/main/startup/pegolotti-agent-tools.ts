import { ipcMain } from 'electron'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { BotNameSchema } from '../../shared/bot-types'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { getPegolottiBusinessPage } from '../../shared/pegolotti-business-modules'
import { savePegolottiProductProposal } from '../bots/pegolotti-product-proposals'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import {
  PEGOLOTTI_MCP_NAME,
  PEGOLOTTI_MCP_ROUTE,
  servePegolottiSupplierTool
} from '../bots/pegolotti-supplier-tool'
import { servePegolottiPurchasingTools } from '../bots/pegolotti-purchasing-tools'
import { registerPegolottiDeclaredCommercialTools } from '../bots/pegolotti-declared-commercial-tools'
import { servePegolottiMcpHttp } from '../bots/pegolotti-supplier-mcp-http'
import { servePegolottiStocksTools } from '../bots/pegolotti-stocks-tools'
import { servePegolottiRecipeTools } from '../bots/pegolotti-recipe-tools'
import { servePegolottiDiscoveryTools } from '../bots/pegolotti-discovery-tools'
import { servePegolottiTreasuryTools } from '../bots/pegolotti-treasury-tools'
import { mainProcessState as state } from './main-process-state'
import { getPegolottiServiceForProfile } from './pegolotti-ipc'
import { authorizePegolottiAgentTool } from './pegolotti-agent-tool-access'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { setSupplierReadAccess } from './pegolotti-supplier-read-access'
import {
  startPegolottiPromotionRunForAgent,
  supplierCollectionOperationsForAgent
} from './pegolotti-supplier-agent-collection'
import { readSupplierPromotionRun } from '../pegolotti/supplier-promotion-run-view'
import { requirePegolottiMainWindow as assertMainWindow } from './pegolotti-main-window'
import { registerPegolottiPurchasingAccessIpc } from './pegolotti-purchasing-access-ipc'
import { registerPegolottiChatDraftIpc } from './pegolotti-chat-draft-ipc'
import { registerPegolottiPriceAssistantIpc } from './pegolotti-price-assistant-ipc'
import { pegolottiProductReviewForAgent } from './pegolotti-restaurant-proposal-actions'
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

const assistantRequest = z.object({
  name: BotNameSchema,
  instructions: z.string().trim().min(1).max(500)
})

export function registerPegolottiAgentTools(): void {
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
      const getService = () => getPegolottiServiceForProfile(currentAgent().profileId)
      const canRead = (id: PegolottiLiveSupplierId, readService = getService) =>
        hasPegolottiSupplierReadAccess(currentAgent().bot, id) &&
        readService().liveSupplierIds().includes(id)
      if (scope.tools === 'discovery') {
        const assertAccess = await requirePegolottiCommercialAccess(
          'supplier-discovery',
          scope.profileId
        ).catch(() => null)
        if (!assertAccess) {
          res.writeHead(403).end()
          return
        }
        return servePegolottiDiscoveryTools(req, res, () => {
          assertAccess()
          return getService()
        })
      }
      if (
        scope.tools === 'stocks' ||
        scope.tools === 'treasury' ||
        scope.tools === 'recipes' ||
        scope.tools === 'purchasing'
      ) {
        const assertAccess = await requirePegolottiCommercialAccess(
          scope.tools === 'purchasing' ? 'preparation' : scope.tools,
          scope.profileId
        ).catch(() => null)
        if (!assertAccess) {
          res.writeHead(403).end()
          return
        }
        const commercialService = () => {
          assertAccess()
          return getService()
        }
        if (scope.tools === 'purchasing') {
          return servePegolottiPurchasingTools(
            req,
            res,
            commercialService,
            (id) => canRead(id, commercialService),
            scope.profileId,
            botId
          )
        }
        if (scope.tools === 'recipes') {
          return servePegolottiRecipeTools(req, res, commercialService, scope.profileId)
        }
        return scope.tools === 'treasury'
          ? servePegolottiTreasuryTools(
              req,
              res,
              commercialService,
              (id) => canRead(id, commercialService),
              scope.profileId
            )
          : servePegolottiStocksTools(req, res, commercialService, scope.profileId)
      }
      if (scope.tools === 'conditions') {
        return servePegolottiMcpHttp(req, res, () => {
          const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
          registerPegolottiDeclaredCommercialTools(
            server,
            getService,
            (id) => getService().liveSupplierIds().includes(id),
            scope.profileId
          )
          return server
        })
      }
      await servePegolottiSupplierTool(
        req,
        res,
        scope.tools,
        getService,
        canRead,
        scope.tools === 'products'
          ? (proposal) => {
              const runtime = state.runtime
              const { bot, profileId } = currentAgent()
              if (!runtime || !bot.chatSessionId) {
                throw new Error('La conversation de l’Agent Produits est indisponible.')
              }
              return savePegolottiProductProposal(
                {
                  botId: bot.id,
                  chatId: bot.chatSessionId,
                  items: runtime.botItems.store(),
                  service: getPegolottiServiceForProfile(profileId),
                  canRead,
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
            return bot.agent === 'codex' && bot.permissionMode === 'ask'
          },
          requireExtensionAccess: requirePegolottiCommercialAccess,
          startPromotionRun: startPegolottiPromotionRunForAgent(scope.profileId, canRead),
          productReview:
            scope.tools === 'products'
              ? pegolottiProductReviewForAgent({
                  profileId: scope.profileId,
                  botId,
                  getService,
                  canRead
                })
              : undefined,
          readPromotionRun: (supplierId, runId) => {
            const service = getService()
            return state.store
              ? readSupplierPromotionRun(state.store, service, scope.profileId, supplierId, runId)
              : null
          }
        }
      )
    }
  })
  ipcMain.handle(
    'pegolotti:setSupplierAgentAccess',
    async (event, botId: unknown, enabled: unknown, supplierId: unknown) => {
      assertMainWindow(event)
      if (
        typeof botId !== 'string' ||
        botId.length > 128 ||
        typeof enabled !== 'boolean' ||
        !isPegolottiLiveSupplierId(supplierId)
      ) {
        throw new Error('Agent fournisseur invalide.')
      }
      const profileId = state.activeOrcaProfile?.profile.id
      if (!profileId) {
        throw new Error('Le profil Pegolotti est en cours de démarrage.')
      }
      await setSupplierReadAccess(profileId, botId, supplierId, enabled)
    }
  )
}
