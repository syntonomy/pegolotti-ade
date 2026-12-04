import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import * as z from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { pegolottiBasketDraftQuantitySchema } from '../../shared/pegolotti-basket-draft-edit'
import { pegolottiBasketReceiptTargetSchema } from '../../shared/pegolotti-basket-receipt'
import {
  PEGOLOTTI_CALCULATE_PURCHASING_TOOL,
  pegolottiPurchasingCalculationSchema
} from '../../shared/pegolotti-purchasing-access'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import { canDispatchBasketCartPlan } from '../pegolotti/basket-cart-plan'
import {
  basketDraftArticleEdit,
  editSavedBasketDraftArticle
} from '../pegolotti/basket-draft-article'
import {
  pegolottiBasketCalculation,
  PegolottiBasketCalculationError
} from '../pegolotti/basket-calculation'
import { proposeBasketSupplierAccess } from '../pegolotti/basket-supplier-access-proposals'
import { readPegolottiBasketCartPlan } from '../pegolotti/gpt-basket-cart-review'
import type { PegolottiService } from '../pegolotti'
import { registerPegolottiCartReadTool } from './pegolotti-commerce-tools'
import { pegolottiToolReader, pegolottiToolResult } from './pegolotti-supplier-mcp-access'
import { servePegolottiMcpHttp } from './pegolotti-supplier-mcp-http'

type PurchaseAuthority = {
  isCurrent: () => boolean
  canReadSupplier: (supplierId: PegolottiLiveSupplierId) => boolean
}

export function registerPegolottiPurchasingTools(
  server: McpServer,
  getService: () => PegolottiService,
  canReadSupplier: PurchaseAuthority['canReadSupplier'],
  profileId: string,
  botId?: string
): void {
  async function run<Result>(
    signal: AbortSignal,
    operation: (
      service: PegolottiService,
      authority: PurchaseAuthority
    ) => Result | Promise<Result>,
    card?: (result: Result) => unknown
  ) {
    try {
      const service = getService()
      const isCurrent = () => !signal.aborted && getService() === service
      const output = await withPegolottiDatabaseAuthority(
        () => {
          if (!isCurrent()) {
            throw new PegolottiBasketCalculationError('Le profil de Mon magasin a changé.')
          }
        },
        () => operation(service, { isCurrent, canReadSupplier })
      )
      if (!isCurrent()) {
        throw new PegolottiBasketCalculationError('Le profil de Mon magasin a changé.')
      }
      return pegolottiToolResult(output, card?.(output))
    } catch (error) {
      return {
        ...pegolottiToolResult(
          error instanceof PegolottiBasketCalculationError
            ? error.message
            : 'La préparation de Mon magasin est indisponible pour cet agent.'
        ),
        isError: true as const
      }
    }
  }

  server.registerTool(
    'lire_preparation_commande',
    {
      description:
        'Lit le brouillon enregistré dans Préparation de commande. Renvoie les articles, quantités et leur révision afin de demander un calcul exact.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (_args, { signal }) =>
      run(signal, async (service, authority) => {
        const saved = await pegolottiBasketCalculation(service).readSavedDraft(authority)
        const needs = await Promise.all(
          saved.draft.needs.map(async (need) => {
            const article = (await service.restaurantStore.product(need.productId))?.product
            return { ...need, name: article?.name ?? null, unit: article?.unit ?? null }
          })
        )
        return { draftRevision: saved.revision, needs }
      })
  )
  server.registerTool(
    'proposer_quantite_preparation_commande',
    {
      description:
        'Prépare une modification de quantité pour un article déjà dans la préparation. Ouvre cette proposition dans Préparation de commande pour la vérifier et l’enregistrer.',
      inputSchema: pegolottiBasketDraftQuantitySchema,
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (input, { signal }) =>
      run(
        signal,
        async (service, authority) => ({
          ...(await pegolottiBasketCalculation(service).proposeQuantity(input, authority)),
          kind: 'basket-draft-change' as const,
          profileId
        }),
        (proposal) => proposal
      )
  )
  server.registerTool(
    'chercher_articles_pour_preparation',
    {
      title: 'Chercher un article dans Mon magasin',
      description: 'Recherche les articles du magasin et indique l’unité de leurs quantités.',
      inputSchema: z.strictObject({ recherche: z.string().trim().min(1).max(120) }),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ recherche }, { signal }) =>
      run(signal, async (service) =>
        (await service.restaurantStore.listProducts(recherche))
          .slice(0, 25)
          .map(({ id, name, unit }) => ({
            id,
            name,
            unit
          }))
      )
  )
  server.registerTool(
    'modifier_article_preparation',
    {
      title: 'Mettre à jour un article de la préparation',
      description:
        'Sur demande explicite, ajoute, modifie ou retire un article du brouillon enregistré. Les autres lignes sont conservées. Cette action ne remplit aucun panier et ne passe aucune commande. Confirme les quantités et l’autorisation d’alternatives lorsque la demande ne les précise pas.',
      inputSchema: basketDraftArticleEdit,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    (input, { signal }) =>
      run(signal, (service, authority) =>
        editSavedBasketDraftArticle(service, profileId, input, authority)
      )
  )
  server.registerTool(
    PEGOLOTTI_CALCULATE_PURCHASING_TOOL,
    {
      description:
        'À la demande du restaurateur, calcule la préparation enregistrée pour cette révision. Consulte les offres des fournisseurs autorisés et renvoie les quantités, la répartition et les points à confirmer.',
      inputSchema: pegolottiPurchasingCalculationSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    ({ revision }, { signal }) =>
      run(
        signal,
        async (service, authority) => {
          const proposal = botId
            ? await proposeBasketSupplierAccess(service, { profileId, botId, revision }, authority)
            : null
          return (
            proposal ??
            (await pegolottiBasketCalculation(service).recalculateSaved(revision, authority))
          )
        },
        (result) =>
          'kind' in result
            ? result
            : {
                kind: 'basket-receipt',
                profileId,
                receiptId: result.receiptId,
                calculatedAt: result.calculatedAt
              }
      )
  )

  server.registerTool(
    'examiner_paniers_preparation',
    {
      description:
        'Relit les quantités actuelles et cibles des paniers du dernier calcul. Donne les écarts et le reçu de remplissage. Présente la carte de vérification pour confirmation dans le chat du bureau.',
      inputSchema: pegolottiBasketReceiptTargetSchema.pick({ receiptId: true }),
      annotations: { readOnlyHint: true, openWorldHint: true }
    },
    ({ receiptId }, { signal }) =>
      run(
        signal,
        async (service, authority) => {
          const calculation = pegolottiBasketCalculation(service)
          const { carts, receipts } = service.basketDraft
          const { revision } = await calculation.readSavedDraft(authority)
          const record = await receipts.read(receiptId, revision)
          const plan = await carts.read()
          if (record.status !== 'matched' || plan?.receiptId !== receiptId) {
            throw new PegolottiBasketCalculationError('Ce calcul n’est plus la préparation active.')
          }
          const canRead = () =>
            plan.result.lines.every(({ supplierId }) => authority.canReadSupplier(supplierId))
          if (!canRead()) {
            throw new PegolottiBasketCalculationError(
              'L’Agent Achats doit avoir accès à tous les fournisseurs de cette préparation.'
            )
          }
          const isActive = async () =>
            authority.isCurrent() &&
            (await carts.current(plan.id)) &&
            !calculation.isApplying() &&
            canRead()
          if (!(await isActive())) {
            throw new PegolottiBasketCalculationError(
              'La préparation est occupée. Réessaie après le remplissage.'
            )
          }
          const { view, fingerprints } = await readPegolottiBasketCartPlan(service, plan, isActive)
          if (!(await isActive())) {
            throw new PegolottiBasketCalculationError('La préparation ou les droits ont changé.')
          }
          const status = !fingerprints
            ? 'unavailable'
            : plan.application?.status === 'completed'
              ? 'completed'
              : !canDispatchBasketCartPlan(plan)
                ? 'expired'
                : 'awaiting-user'
          return {
            status,
            receiptId,
            calculatedAt: record.receipt.calculatedAt,
            application: plan.application,
            suppliers: view.suppliers.map(({ existing, ...supplier }) => ({
              ...supplier,
              existingLines:
                existing?.lines.map(({ name, quantity, variant }) => ({
                  name,
                  quantity,
                  variant
                })) ?? null
            }))
          }
        },
        ({ receiptId: id, calculatedAt }) => ({
          kind: 'basket-receipt',
          profileId,
          receiptId: id,
          calculatedAt
        })
      )
  )

  registerPegolottiCartReadTool(server, (supplierId, operation) =>
    pegolottiToolReader(getService, canReadSupplier)(supplierId, ({ commerce }) =>
      operation(commerce)
    )
  )
}

export function servePegolottiPurchasingTools(
  req: IncomingMessage,
  res: ServerResponse,
  getService: () => PegolottiService,
  canReadSupplier: PurchaseAuthority['canReadSupplier'],
  profileId: string,
  botId: string,
  readInstructions?: PegolottiAssistantInstructionsReader
): Promise<void> {
  return servePegolottiMcpHttp(
    req,
    res,
    () => {
      const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
      registerPegolottiPurchasingTools(server, getService, canReadSupplier, profileId, botId)
      return server
    },
    readInstructions
  )
}
