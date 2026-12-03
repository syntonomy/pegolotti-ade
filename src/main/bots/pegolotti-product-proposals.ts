import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { createHash } from 'node:crypto'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { isOpenBotItemStatus, BOT_ITEM_LIMITS } from '../../shared/bots/bot-items'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PEGOLOTTI_PROPOSAL_KINDS,
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS
} from '../../shared/pegolotti-restaurant-store'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import { catalogueStorePackQuantity } from '../pegolotti/restaurant-purchase-packaging'
import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemRecord } from './bot-items-schema'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'

export const pegolottiProductProposalOffers = z
  .array(
    z.object({
      fournisseur: pegolottiLiveSupplierIdSchema,
      produit: z.string().trim().min(1).max(240),
      type: z.enum(PEGOLOTTI_PROPOSAL_KINDS),
      preuves: z.string().trim().min(12).max(800),
      points_a_verifier: z.string().trim().max(500).optional()
    })
  )
  .min(1)
  .max(6)
const proposal = z.object({
  article: z.uuid(),
  offres: pegolottiProductProposalOffers
})

export type PegolottiProductProposal = z.infer<typeof proposal>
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
        'Enregistre une proposition dans la tâche native À valider. Classe une référence dans identique (même produit, même format), autre_conditionnement (même produit vendu sous un autre format) ou alternative (produit différent qui peut convenir). Donne les preuves d’identité et de format disponibles dans les catalogues autorisés.',
      inputSchema: proposal.shape,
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
      } catch {
        return {
          ...pegolottiToolResult(
            'La proposition n’a pas été enregistrée. Vérifie les références, les accès et l’état du chat.'
          ),
          isError: true
        }
      }
    }
  )
}

const writing = new Map<string, Promise<void>>()
const reviewQuestion =
  'Vérifie les preuves ci-dessus. Pour retenir une offre, ouvre la décision dans Mon magasin.'

export function pegolottiProductProposalUid(botId: string, productId: string): string {
  return `pegolotti-product-${createHash('sha256')
    .update(JSON.stringify([botId, productId]))
    .digest('hex')}`
}

export function withPegolottiProductProposalItem<T>(uid: string, operation: () => Promise<T>) {
  return runKeyedSerializedOperation(writing, uid, operation)
}

type ProductProposalContext = {
  botId: string
  chatId: string
  items: Pick<BotItemsRemote, 'get' | 'add' | 'set' | 'events'>
  service: {
    storageRevision: PegolottiService['storageRevision']
    restaurantStore: Pick<PegolottiService['restaurantStore'], 'product' | 'productProposals'>
    commerce: Pick<PegolottiService['commerce'], 'product'>
    supplierDirectory?: PegolottiService['supplierDirectory']
  }
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
  beforeProposalWrite?: () => void | Promise<void>
  protectExistingProposal?: boolean
  changed: () => void
}

async function confirmsPublication(
  items: ProductProposalContext['items'],
  item: BotItemRecord,
  baseEvent: number | null,
  botId: string,
  chatId: string
): Promise<boolean> {
  if (baseEvent === null || item.questionEvent === null || item.questionEvent <= baseEvent) {
    return false
  }
  const [question, status] = await items.events(item.uid, item.questionEvent - 1, 2)
  const authoredByRole = [question, status].every(
    (event) =>
      event?.actor.kind === 'bot' && event.actor.botId === botId && event.actor.chatId === chatId
  )
  return (
    authoredByRole &&
    question?.id === item.questionEvent &&
    question.kind === 'commented' &&
    question.data.text === reviewQuestion &&
    status?.id === item.lastEventId &&
    status.kind === 'status' &&
    status.data.to === 'needs_you'
  )
}

type ProposalPublication = { uid: string; revision: number; nativeItemVersion: number }

export class ExistingPegolottiProductProposal extends Error {}

export async function savePegolottiProductProposal(
  context: ProductProposalContext,
  input: PegolottiProductProposal
): Promise<{
  tache: number
  etat: 'enregistree' | 'deja_cloturee'
  publication?: ProposalPublication
}> {
  const { botId, chatId, items, service, canRead, changed } = context
  const uid = pegolottiProductProposalUid(botId, input.article)
  const assertAccess = (): void => {
    if (!input.offres.every(({ fournisseur }) => canRead(fournisseur))) {
      throw new Error('Les droits de cette proposition ont changé.')
    }
  }
  return withPegolottiDatabaseAuthority(assertAccess, () =>
    withPegolottiProductProposalItem(uid, async () => {
      const existing = await items.get(uid)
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
      if (existing && !isOpenBotItemStatus(existing.status)) {
        return { tache: existing.number, etat: 'deja_cloturee' }
      }
      await context.beforeProposalWrite?.()
      const details = await service.restaurantStore.product(input.article)
      if (!details?.purchasedFrom?.some(canRead)) {
        throw new Error('Aucun achat fournisseur autorisé pour cet article.')
      }
      const keys = new Set<string>()
      const directory = service.supplierDirectory?.()
      const candidates = await Promise.all(
        input.offres.map(async ({ fournisseur, produit, type, preuves, points_a_verifier }) => {
          const key = JSON.stringify([fournisseur, produit])
          const known = details.offers.some(
            ({ supplierId, supplierProductId }) =>
              supplierId === fournisseur && supplierProductId === produit
          )
          const candidate = canRead(fournisseur)
            ? await service.commerce.product(fournisseur, produit)
            : null
          if (!candidate || known || keys.has(key) || candidate.availability === 'unavailable') {
            throw new Error('La référence ne peut pas être proposée.')
          }
          keys.add(key)
          const unit = details.product.unit
          const pack = catalogueStorePackQuantity(candidate, unit)
          const contents =
            pack === null
              ? 'Quantité par colis à vérifier'
              : `${pack.toLocaleString('fr-FR')} ${unit === 'piece' ? 'pièces' : unit} par colis`
          const supplierName =
            directory?.find(({ id }) => id === fournisseur)?.name ?? 'Fournisseur'
          const evidence = `${PEGOLOTTI_STORE_RELATIONSHIP_LABELS[type]} · ${supplierName} · ${candidate.name.slice(0, 200)}\nRéférence ${(candidate.reference ?? candidate.id).slice(0, 200)} · Format ${candidate.packaging?.slice(0, 200) ?? 'à vérifier'} · ${contents} · Relevé ${candidate.observedAt.slice(0, 40)}\nPreuves ${preuves}${points_a_verifier ? `\nÀ vérifier ${points_a_verifier}` : ''}`
          return { supplierId: fournisseur, supplierProductId: produit, kind: type, evidence }
        })
      )
      const title = `Rapprochements à vérifier · ${details.product.name}`.slice(
        0,
        BOT_ITEM_LIMITS.title
      )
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
      const description = recorded.candidates.map(({ evidence }) => evidence).join('\n\n')
      const ownerChat = existing?.chatId ?? chatId
      const actor = { kind: 'bot', botId, chatId: ownerChat } as const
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
            status: 'needs_you',
            comment: reviewQuestion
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
        item.status === 'needs_you' &&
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
        etat: 'enregistree',
        ...(nativeItemVersion !== null && {
          publication: { uid, revision: recorded.revision, nativeItemVersion }
        })
      }
    })
  )
}
