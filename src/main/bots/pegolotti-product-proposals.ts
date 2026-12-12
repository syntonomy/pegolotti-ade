import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { createHash } from 'node:crypto'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { isOpenBotItemStatus, BOT_ITEM_LIMITS } from '../../shared/bots/bot-items'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiService } from '../pegolotti'
import { reviewPegolottiProductCandidates } from './pegolotti-product-reviewed-candidates'
import {
  pegolottiProductProposalSchema,
  type PegolottiProductProposal
} from './pegolotti-product-proposal-schema'
import {
  automaticProductMatchNote,
  completePublishedProductProposals,
  confirmsPublication,
  isAutomaticallyCompletedProductProposal,
  reviewQuestion
} from './pegolotti-product-proposal-reopening'
import type { BotItemsRemote } from './bot-items-ops'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'
import { productProposalFailure } from './pegolotti-product-proposal-failure'

export { pegolottiProductProposalOffers } from './pegolotti-product-proposal-schema'
export type { PegolottiProductProposal } from './pegolotti-product-proposal-schema'
export type SavePegolottiProductProposal = (
  input: PegolottiProductProposal
) => ReturnType<typeof savePegolottiProductProposal>

export function registerPegolottiProductProposals(
  server: McpServer,
  save: SavePegolottiProductProposal
): void {
  server.registerTool(
    'proposer_rapprochement_produit',
    {
      description:
        'Enregistre les preuves puis applique les rapprochements documentés dans Mon magasin. Classe identique (même produit et format), autre_conditionnement (même produit sous un autre format) ou alternative (produit distinct qui convient au même usage). Une ambiguïté sur l’identité doit figurer dans points_a_verifier et empêche son application. Une unité vendue ou conversion inconnue se signale séparément dans conversion_a_verifier : l’identité peut être rapprochée avec quantité null. Pour un premier lien sans référence active, recopie achat depuis achatsSources de consulter_article_magasin ; crée d’abord la référence exacte retrouvée chez le fournisseur de cet achat. Peut réattester une référence devenue obsolète. Ne passe aucune commande.',
      inputSchema: pegolottiProductProposalSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async (input) => {
      try {
        return pegolottiToolResult(await save(input))
      } catch (error) {
        return productProposalFailure(error)
      }
    }
  )
}

const writing = new Map<string, Promise<void>>()
export function pegolottiProductProposalUid(botId: string, productId: string): string {
  return `pegolotti-product-${createHash('sha256')
    .update(JSON.stringify([botId, productId]))
    .digest('hex')}`
}

export function withPegolottiProductProposalItem<T>(uid: string, operation: () => Promise<T>) {
  return runKeyedSerializedOperation(writing, uid, operation)
}

export type ProductProposalContext = {
  botId: string
  chatId: string
  items: Pick<BotItemsRemote, 'get' | 'add' | 'set' | 'events'> &
    Partial<Pick<BotItemsRemote, 'ownerStatus'>>
  service: {
    storageRevision: PegolottiService['storageRevision']
    restaurantStore: Pick<PegolottiService['restaurantStore'], 'product' | 'productProposals'> & {
      productReview?: Pick<
        PegolottiService['restaurantStore']['productReview'],
        'historicalSuppliers'
      >
    }
    commerce: Pick<PegolottiService['commerce'], 'product'>
    supplierDirectory?: PegolottiService['supplierDirectory']
  }
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
  beforeProposalWrite?: () => void | Promise<void>
  protectExistingProposal?: boolean
  changed: () => void
}

type ProposalPublication = { uid: string; revision: number; nativeItemVersion: number }

export class ExistingPegolottiProductProposal extends Error {}

type ProductMatchApplication = Awaited<
  ReturnType<PegolottiService['restaurantStore']['productProposals']['applyReviewed']>
>

export async function savePegolottiProductProposal(
  context: ProductProposalContext,
  input: PegolottiProductProposal
): Promise<{
  tache: number
  etat: 'enregistree' | 'deja_cloturee'
  publication?: ProposalPublication
  appliques?: ProductMatchApplication['appliques']
  a_verifier?: ProductMatchApplication['a_verifier']
}> {
  const { botId, chatId, items, service, canRead, changed } = context
  const pending = await service.restaurantStore.productProposals.pendingForProducts([input.article])
  const uid =
    pending.find((proposal) => proposal.botId === botId)?.uid ??
    pegolottiProductProposalUid(botId, input.article)
  let reviewedSuppliers: readonly PegolottiLiveSupplierId[] = []
  const assertAccess = (): void => {
    if (
      !input.offres.every(({ fournisseur }) => canRead(fournisseur)) ||
      !reviewedSuppliers.every((id) => canRead(id))
    ) {
      throw new Error('Les droits de cette proposition ont changé.')
    }
  }
  const result = await withPegolottiDatabaseAuthority(assertAccess, () =>
    withPegolottiProductProposalItem(uid, async () => {
      let existing = await items.get(uid)
      const automaticallyCompleted = await isAutomaticallyCompletedProductProposal(
        items,
        existing,
        botId
      )
      if (existing && existing.ownerBotId !== botId) {
        throw new Error('Cette tâche est rattachée à un autre assistant.')
      }
      if (
        context.protectExistingProposal &&
        (existing || (await service.restaurantStore.productProposals.review(uid)))
      ) {
        throw new ExistingPegolottiProductProposal(
          'Cette nouvelle preuve doit être examinée avec la proposition existante.'
        )
      }
      if (existing && !isOpenBotItemStatus(existing.status) && !automaticallyCompleted) {
        return { tache: existing.number, etat: 'deja_cloturee' as const }
      }
      await context.beforeProposalWrite?.()
      const details = await service.restaurantStore.product(input.article)
      if (!details?.purchasedFrom?.some((id) => canRead(id))) {
        throw new Error('Aucun achat fournisseur autorisé pour cet article.')
      }
      const { candidates, reviewedMatches } = await reviewPegolottiProductCandidates(
        input,
        details,
        context
      )
      reviewedSuppliers = reviewedMatches.flatMap((match) => match.authorizedSuppliers)
      const proposals = service.restaurantStore.productProposals
      const revision = service.storageRevision()
      await context.beforeProposalWrite?.()
      const assertRecordCurrent = (): void => {
        const current = service.storageRevision()
        if (current !== revision && current !== revision + 1) {
          throw new Error('Les données de la proposition ont changé pendant sa validation.')
        }
      }
      assertRecordCurrent()
      const recorded = await withPegolottiDatabaseAuthority(assertRecordCurrent, () =>
        proposals.record({
          uid,
          botId,
          productId: input.article,
          candidates,
          newItem: !existing,
          publicationBaseEvent: existing?.lastEventId ?? 0
        })
      )
      const ownerChat = existing?.chatId ?? chatId
      const actor = { kind: 'bot', botId, chatId: ownerChat } as const
      if (existing && automaticallyCompleted && recorded.changed) {
        await items.set(uid, { status: 'working' }, actor, undefined, existing.version)
        existing = await items.get(uid)
      }
      assertAccess()
      const application = await withPegolottiDatabaseAuthority(assertAccess, () =>
        proposals.applyReviewed(uid, recorded.revision, reviewedMatches)
      )
      if (existing && automaticallyCompleted && !recorded.changed) {
        const nativeItemVersion =
          recorded.nativeVersion ??
          ((await proposals.bindNativeVersion(uid, recorded.revision, existing.version))
            ? existing.version
            : null)
        return {
          tache: existing.number,
          etat: 'enregistree' as const,
          ...application,
          ...(nativeItemVersion !== null && {
            publication: { uid, revision: recorded.revision, nativeItemVersion }
          })
        }
      }
      // Replacement suggestions stay visible on the article without asking the owner; only identity doubts do.
      const suggestions = new Set(
        candidates.flatMap(({ kind, supplierId, supplierProductId }) =>
          kind === 'alternative' ? [JSON.stringify([supplierId, supplierProductId])] : []
        )
      )
      const ownerQuestions = application.a_verifier.filter(
        ({ supplierId, supplierProductId }) =>
          !suggestions.has(JSON.stringify([supplierId, supplierProductId]))
      )
      const allApplied =
        ownerQuestions.length === 0 &&
        application.appliques.length + application.a_verifier.length === candidates.length
      const title =
        `${allApplied ? 'Rapprochements appliqués' : 'Rapprochements à vérifier'} · ${details.product.name}`.slice(
          0,
          BOT_ITEM_LIMITS.title
        )
      const reviewed = await proposals.review(uid)
      const description = (reviewed?.candidates ?? recorded.candidates)
        .map(({ evidence }) => evidence)
        .join('\n\n')
      assertAccess()
      if (!existing) {
        await items.add(
          {
            uid,
            title,
            description,
            ownerBotId: botId,
            chatId,
            source: { kind: 'home', title: 'Agent Produits' },
            status: 'working',
            links: []
          },
          actor
        )
      }
      let publishedEvent: number | null = null
      if (
        !existing ||
        existing.description !== description ||
        existing.version === 1 ||
        (recorded.completeAutomatically && recorded.changed)
      ) {
        if (!recorded.candidates.every(({ supplierId }) => canRead(supplierId))) {
          throw new Error('Les accès fournisseur de la proposition ont changé.')
        }
        const outcome = await items.set(
          uid,
          {
            title,
            description,
            status: allApplied ? 'done' : 'needs_you',
            ...(allApplied
              ? {
                  note: automaticProductMatchNote
                }
              : { comment: reviewQuestion })
          },
          actor,
          undefined,
          existing?.version ?? 1
        )
        publishedEvent = outcome.eventId
      }
      const item = await items.get(uid)
      if (!item) {
        throw new Error('La tâche n’est pas disponible.')
      }
      let nativeItemVersion = recorded.nativeVersion
      if (
        nativeItemVersion === null &&
        (item.status === 'needs_you' || (allApplied && item.status === 'done')) &&
        item.ownerBotId === botId &&
        item.chatId === ownerChat &&
        item.title === title &&
        item.description === description &&
        (publishedEvent === item.lastEventId ||
          (await confirmsPublication(
            items,
            item,
            recorded.publicationBaseEvent,
            botId,
            ownerChat
          ))) &&
        (await proposals.bindNativeVersion(uid, recorded.revision, item.version))
      ) {
        nativeItemVersion = item.version
      }
      if (publishedEvent !== null || nativeItemVersion !== recorded.nativeVersion) {
        changed()
      }
      return {
        tache: item.number,
        etat: 'enregistree' as const,
        ...application,
        ...(nativeItemVersion !== null && {
          publication: { uid, revision: recorded.revision, nativeItemVersion }
        })
      }
    })
  )
  await completePublishedProductProposals(context, input.article, reviewedSuppliers)
  return result
}
