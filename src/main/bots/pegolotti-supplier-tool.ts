import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { pegolottiLiveSupplierIdSchema as supplierSchema } from '../../shared/pegolotti-supplier-id-schema'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import type { PegolottiService } from '../pegolotti'
import type { PegolottiProductProposalActions } from '../startup/pegolotti-restaurant-proposal-actions'
import type { PegolottiAssistantViewToolInput } from '../../shared/pegolotti-assistant-view'
import { registerPegolottiAssistantViewTool } from './pegolotti-assistant-view-tool'
import {
  registerSupplierPortalTools,
  registerPegolottiCatalogueSearchTool,
  type ConsultSupplierPortal,
  pegolottiCommerceReader,
  registerPegolottiCommerceTools,
  type PegolottiCommerceReadings
} from './pegolotti-commerce-tools'
import {
  registerPegolottiSupplierDocumentTools,
  registerPegolottiDocumentPriceTool,
  registerPegolottiSupplierOrderTools,
  type PegolottiDocumentPriceReadings,
  type PegolottiSupplierDocumentReadings
} from './pegolotti-supplier-document-tools'
import {
  registerPegolottiRecordedPriceTools,
  type PegolottiRecordedPriceReadings
} from './pegolotti-recorded-price-tools'
import { servePegolottiMcpHttp } from './pegolotti-supplier-mcp-http'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { registerPegolottiOrderCatalogueCaseTool } from './pegolotti-order-catalogue-case-tool'
import {
  registerPegolottiSupplierCollectionTools,
  registerPegolottiSupplierStatusTools,
  type PegolottiSupplierCollectionOperations,
  type SupplierCollectionToolReadings
} from './pegolotti-supplier-collection-tools'
import {
  registerPegolottiProductTools,
  type PegolottiProductReadings
} from './pegolotti-product-tools'
import type { PegolottiProductToolScope } from './pegolotti-product-management-tools'
import {
  registerPegolottiProductProposals,
  type SavePegolottiProductProposal
} from './pegolotti-product-proposals'
import {
  registerPegolottiPromotionRunTool,
  type ReadPegolottiPromotionRun,
  type StartPegolottiPromotionRun
} from './pegolotti-promotion-run-tool'
import {
  registerPegolottiSupplierCatalogueActions,
  type SupplierCatalogueActionReadings
} from './pegolotti-supplier-catalogue-actions'
import {
  registerPegolottiPriceViewTools,
  type PegolottiPriceViewReadings
} from './pegolotti-price-view-tools'
import {
  registerPegolottiProductReviewCompletionTool,
  type PegolottiArticleReviewTools
} from './pegolotti-product-review-completion-tool'
import { PegolottiToolRefusal } from './pegolotti-tool-failure'

export { PEGOLOTTI_MCP_NAME }
export const PEGOLOTTI_MCP_ROUTE = 'pegolotti-supplier-read'
export type PegolottiSupplierToolScope =
  | 'connection'
  | 'prices'
  | 'price-watch'
  | 'invoices'
  | 'orders'
  | 'suppliers'
  | 'all'
  | 'products'

type SupplierReadings = PegolottiSupplierDocumentReadings &
  PegolottiDocumentPriceReadings &
  Pick<PegolottiService, 'readSupplierRunHistory'> &
  PegolottiRecordedPriceReadings &
  PegolottiProductReadings &
  SupplierCollectionToolReadings &
  PegolottiPriceViewReadings &
  SupplierCatalogueActionReadings & {
    commerce?: PegolottiCommerceReadings
    orderCatalogueCases?: Pick<PegolottiService['orderCatalogueCases'], 'read' | 'readEvidence'>
  }
type Supplier = PegolottiLiveSupplierId
type ReadAccess = (supplier: Supplier) => boolean
type SupplierMcpContext = {
  readInstructions?: PegolottiAssistantInstructionsReader
  profileId?: string
  readPromotionRun?: ReadPegolottiPromotionRun
  startPromotionRun?: StartPegolottiPromotionRun
  allowWrites?: () => boolean
  requireExtensionAccess?: PegolottiProductToolScope['requireExtensionAccess']
  assertAssistantViewAccess?: (input: PegolottiAssistantViewToolInput) => Promise<void>
  productReview?: PegolottiProductProposalActions
  articleReview?: PegolottiArticleReviewTools
  canReadActive?: ReadAccess
}

export function createPegolottiSupplierMcp(
  scope: PegolottiSupplierToolScope,
  getReadings: () => SupplierReadings,
  canRead: ReadAccess,
  saveProposal?: SavePegolottiProductProposal,
  consultPortal?: ConsultSupplierPortal,
  collection?: PegolottiSupplierCollectionOperations,
  context?: SupplierMcpContext
): McpServer {
  const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
  const read = pegolottiToolReader(getReadings, canRead)
  const readCommerce = pegolottiCommerceReader(read)
  if (context?.profileId && context.assertAssistantViewAccess) {
    registerPegolottiAssistantViewTool(server, context.profileId, context.assertAssistantViewAccess)
  }
  if (scope === 'suppliers' || scope === 'price-watch') {
    registerPegolottiSupplierCatalogueActions(server, read, scope, context?.allowWrites)
    if (context?.readPromotionRun) {
      const start = context.startPromotionRun
      registerPegolottiPromotionRunTool(
        server,
        read,
        context.readPromotionRun,
        start &&
          ((id, signal) => {
            if (context.allowWrites?.() === false) {
              throw new PegolottiToolRefusal(
                'access_missing',
                'Les actions de suivi ne sont pas autorisées pour cet agent.'
              )
            }
            return start(id, signal)
          })
      )
    }
  }
  if (
    consultPortal &&
    (scope === 'suppliers' ||
      scope === 'prices' ||
      scope === 'all' ||
      scope === 'products' ||
      scope === 'price-watch')
  ) {
    const suppliers = getReadings().supplierDirectory?.(true) ?? []
    const active = context?.canReadActive ?? canRead
    const consult = (id: Supplier, signal: AbortSignal) =>
      read(id, async () => {
        if (!active(id)) {
          throw new Error('Ce portail fournisseur est indisponible.')
        }
        const result = await consultPortal(id, signal)
        if (!active(id)) {
          throw new Error('Les autorisations du portail ont changé.')
        }
        return result
      })
    registerSupplierPortalTools(server, suppliers, active, consult)
  }
  const annotations = { readOnlyHint: true, openWorldHint: false }
  if (scope === 'products') {
    registerPegolottiProductTools(
      server,
      read,
      canRead,
      context?.profileId
        ? {
            profileId: context.profileId,
            allowWrites: context.allowWrites ?? (() => false),
            requireExtensionAccess: context.requireExtensionAccess,
            productReview: context.productReview,
            articleReview: context.articleReview,
            canReadActive: context.canReadActive
          }
        : undefined
    )
    registerPegolottiOrderCatalogueCaseTool(server, read)
    if (context?.articleReview) {
      registerPegolottiProductReviewCompletionTool(server, context.articleReview)
    }
    if (saveProposal) {
      registerPegolottiProductProposals(server, saveProposal)
    }
    return server
  }
  if (scope === 'orders') {
    registerPegolottiSupplierOrderTools(server, read, context?.profileId, true)
    return server
  }
  const prepare = (supplier: Supplier) =>
    read(
      supplier,
      (service) => {
        const registered = service.supplierDirectory?.().find(({ id }) => id === supplier)
        if (!registered) {
          throw new Error('Fournisseur indisponible.')
        }
        return {
          supplierName: registered.name,
          connectionStatus: 'needs_login',
          lastSyncedAt: null
        }
      },
      (result) => ({ kind: 'connection', supplierId: supplier, ...result }),
      false
    )

  if (scope === 'connection' || scope === 'all' || scope === 'suppliers') {
    const description =
      'Guide vers la connexion ou l’import de PDF selon le fournisseur. Pour une connexion, la personne s’identifie sur le portail. Ne demande aucun identifiant dans la conversation.'
    server.registerTool(
      'preparer_connexion_fournisseur',
      { description, annotations, inputSchema: { fournisseur: supplierSchema } },
      ({ fournisseur }) => prepare(fournisseur)
    )
  }
  if (scope === 'connection') {
    return server
  }
  if (scope === 'suppliers') {
    registerPegolottiSupplierCollectionTools(server, getReadings, canRead, collection)
    registerPegolottiCommerceTools(server, readCommerce, context?.profileId, 'evidence')
    return server
  }

  registerPegolottiSupplierStatusTools(server, read, canRead)

  if (scope === 'prices' || scope === 'all') {
    registerPegolottiCommerceTools(server, readCommerce, context?.profileId)
  }
  if (scope === 'prices' || scope === 'all' || scope === 'price-watch') {
    registerPegolottiRecordedPriceTools(server, read, scope === 'price-watch')
  }

  if (scope === 'invoices' || scope === 'all') {
    registerPegolottiSupplierDocumentTools(
      server,
      read,
      context?.profileId,
      () => scope === 'invoices' && context?.allowWrites?.() === true
    )
    registerPegolottiSupplierOrderTools(server, read, context?.profileId)
  }
  if (scope === 'price-watch') {
    registerPegolottiCatalogueSearchTool(server, readCommerce, 'evidence', context?.profileId)
    registerPegolottiDocumentPriceTool(server, read)
    registerPegolottiPriceViewTools(server, read, canRead)
  }
  return server
}

export function servePegolottiSupplierTool(
  req: IncomingMessage,
  res: ServerResponse,
  scope: PegolottiSupplierToolScope,
  getReadings: () => SupplierReadings,
  canRead: ReadAccess,
  saveProposal?: SavePegolottiProductProposal,
  consultPortal?: ConsultSupplierPortal,
  collection?: PegolottiSupplierCollectionOperations,
  context?: SupplierMcpContext
): Promise<void> {
  return servePegolottiMcpHttp(
    req,
    res,
    () =>
      createPegolottiSupplierMcp(
        scope,
        getReadings,
        canRead,
        saveProposal,
        consultPortal,
        collection,
        context
      ),
    context?.readInstructions
  )
}
