import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'
import type { createEasyCmdCatalogueReader } from './easycmd-catalogue-reader'
import { easyCmdLoginPath } from './easycmd-catalogue-reader'
import type { createEasyCmdCartSelection } from './easycmd-cart-selection'
import { easyCmdCartPaths, easyCmdDraftId, easyCmdDraftPath } from './easycmd-cart-reader'
import { requireSupplierResponse } from './declarative-supplier-response'
import {
  assertPegolottiCartContext,
  assertPegolottiCartQuantity,
  cartRetainsLines
} from './supplier-cart-expectation'
import {
  createEasyCmdDraftAccess,
  easyCmdDraftContext,
  type EasyCmdDraftDiscarded
} from './easycmd-cart-draft'
import { freshEasyCmdCartArticle } from './easycmd-cart-article'
import { easyCmdOrderPaths } from './easycmd-order-list-pages'
import { SupplierCartRefusedError, supplierCartRefusal } from './supplier-cart-refusal'

type Transport = Pick<SupplierPortalSession, 'read' | 'postJson' | 'postCart' | 'openCheckout'>
type Selection = ReturnType<typeof createEasyCmdCartSelection>

async function jsonReply(response: Response, path: string, origin: string): Promise<unknown> {
  requireSupplierResponse(response, new URL(easyCmdLoginPath, origin))
  if (
    response.redirected ||
    response.url !== new URL(path, origin).href ||
    !/^application\/json\b/iu.test(response.headers.get('content-type') ?? '')
  ) {
    throw new Error('Le portail Easy CMD n’a pas confirmé le brouillon attendu.')
  }
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > 1024 * 1024) {
    throw new Error('La réponse panier Easy CMD est trop volumineuse.')
  }
  return JSON.parse(new TextDecoder().decode(bytes))
}

export function createEasyCmdCart(
  supplierId: PegolottiLiveSupplierId,
  origin: string,
  transport: Transport,
  reader: ReturnType<typeof createEasyCmdCatalogueReader>,
  selection: Selection,
  onDiscarded?: EasyCmdDraftDiscarded,
  preserveEmptyOrderDraft?: string
) {
  const drafts = createEasyCmdDraftAccess(
    supplierId,
    origin,
    transport,
    reader,
    selection,
    onDiscarded,
    preserveEmptyOrderDraft
  )
  const readDraft = drafts.read
  const cart: NonNullable<SupplierAdapter['cart']> = {
    canChangeVariant: false,
    async read(account) {
      return (await readDraft(account)).cart
    },
    async readWithContext(account) {
      return easyCmdDraftContext(await readDraft(account))
    },
    discardEmptyContext: drafts.discardEmpty,
    async change(account, change, product, expected, authorizeWrite) {
      if (change.kind === 'set-variant') {
        throw new Error('Le remplacement de variante Easy CMD est indisponible.')
      }
      const before = await readDraft(account)
      assertPegolottiCartQuantity(before.cart, expected)
      assertPegolottiCartContext(easyCmdDraftContext(before).contextKey, expected)
      const id = change.kind === 'add' ? change.productId : change.lineId
      const existing = before.controls.get(id)
      const quantity =
        change.kind === 'remove'
          ? 0
          : change.kind === 'add'
            ? (existing?.line.quantity ?? 0) + change.quantity
            : change.quantity
      if (
        !Number.isSafeInteger(quantity) ||
        quantity < 0 ||
        quantity > 10_000 ||
        (quantity > 0 && !isPegolottiCatalogueQuantityValid(quantity, product ?? {}))
      ) {
        throw new Error('La quantité Easy CMD demandée est invalide.')
      }
      if (change.kind !== 'add' && (!existing || !before.draftId)) {
        throw new Error('Cette ligne du brouillon Easy CMD a changé.')
      }
      const article =
        change.kind === 'add' && product
          ? await freshEasyCmdCartArticle(reader, account, product)
          : null
      if (change.kind === 'add' && (!article || product?.id !== id)) {
        throw new Error('Cet article Easy CMD doit être actualisé.')
      }
      if (
        article &&
        existing &&
        (Math.round(existing.priceHt * existing.conditionnement * 100) !==
          Math.round(article.priceHt! * 100) ||
          existing.conditionnement !== article.lot ||
          existing.unit !== article.unit)
      ) {
        throw new Error(
          'Le prix ou le conditionnement de la ligne Easy CMD a changé. Actualise le panier.'
        )
      }
      const latest = await readDraft(account)
      if (
        latest.draftId !== before.draftId ||
        latest.cart.lines.length !== before.cart.lines.length ||
        !cartRetainsLines(latest.cart, before.cart.lines)
      ) {
        throw new Error('Le brouillon Easy CMD a changé avant la modification.')
      }
      assertPegolottiCartContext(easyCmdDraftContext(latest).contextKey, {
        ...expected,
        productId: id,
        quantity: existing?.line.quantity ?? 0,
        contextKey: easyCmdDraftContext(before).contextKey
      })
      const authorized = await readDraft(account)
      if (
        authorized.draftId !== before.draftId ||
        !cartRetainsLines(authorized.cart, before.cart.lines) ||
        authorized.cart.lines.length !== before.cart.lines.length
      ) {
        throw new Error('Le brouillon Easy CMD a changé avant l’écriture.')
      }
      assertPegolottiCartContext(easyCmdDraftContext(authorized).contextKey, {
        productId: id,
        quantity: existing?.line.quantity ?? 0,
        contextKey: easyCmdDraftContext(before).contextKey
      })
      let nextId = before.draftId
      let writeFailure: unknown
      let marked = false
      let posted = false
      try {
        if ((!existing || !nextId) && article) {
          if (!nextId) {
            await selection.markCreating(account)
            marked = true
          }
          if ((await reader.verifyAccount()) !== account) {
            throw new SupplierLoginRequired('Le compte Easy CMD a changé avant l’ajout.')
          }
          await authorizeWrite?.()
          posted = true
          const reply = await jsonReply(
            await transport.postJson(easyCmdCartPaths.add, {
              listArticleToAdd: [
                {
                  qte: String(quantity),
                  article_code: id,
                  prixHT: article.priceHt,
                  conditionnement: article.lot,
                  unite: article.unit
                }
              ],
              idCommande: `CM${nextId ? nextId.padStart(6, '0') : '000000'}`,
              idClient: before.clientId
            }),
            easyCmdCartPaths.add,
            origin
          )
          const accepted =
            !!reply &&
            typeof reply === 'object' &&
            'success' in reply &&
            reply.success === true &&
            'meta_code' in reply &&
            String(reply.meta_code) === '200'
          if (!accepted || !('commandeId' in reply)) {
            const unverified =
              'La création du brouillon Easy CMD reste à vérifier sur le portail. Ne répète pas l’ajout.'
            // Only an explicit failure is a refusal; an accepted reply without a draft stays unverified.
            throw accepted || !reply || typeof reply !== 'object'
              ? new Error(unverified)
              : supplierCartRefusal(unverified, reply)
          }
          const confirmed = easyCmdDraftId(String(reply.commandeId))
          if (!confirmed || (nextId && nextId !== confirmed)) {
            throw new Error('Le portail Easy CMD a changé de brouillon.')
          }
          if (!nextId) {
            await selection.save(account, confirmed)
            nextId = confirmed
          }
        } else {
          await authorizeWrite?.()
          const response = await transport.postCart(
            easyCmdCartPaths.quantity,
            new URLSearchParams({ idArticle: id, idCommande: nextId!, nb: String(quantity) })
          )
          const reply = await jsonReply(response, easyCmdCartPaths.quantity, origin)
          if (!Array.isArray(reply) || reply.length !== 1 || reply[0]?.dsisEtat !== 1) {
            const unverified =
              'La quantité du brouillon Easy CMD reste à vérifier. Actualise le panier avant de réessayer.'
            const state =
              Array.isArray(reply) && reply.length === 1 ? reply[0]?.dsisEtat : undefined
            throw typeof state === 'number'
              ? supplierCartRefusal(unverified, reply)
              : new Error(unverified)
          }
        }
      } catch (error) {
        if (!nextId) {
          // Nothing reached the portal, so the creation marker would only lock the cart.
          if (marked && !posted) {
            await selection.save(account, null)
          }
          throw error
        }
        writeFailure = error
      }
      const after = await readDraft(account)
      const retained = before.cart.lines.filter((line) => line.productId !== id)
      const observed = after.cart.lines.find((line) => line.productId === id)
      if (
        after.draftId !== nextId ||
        (observed?.quantity ?? 0) !== quantity ||
        !cartRetainsLines(after.cart, retained) ||
        after.cart.lines.length !== retained.length + (quantity > 0 ? 1 : 0)
      ) {
        const unconfirmed =
          'Le portail Easy CMD n’a pas confirmé la modification. Actualise le panier avant de réessayer.'
        throw writeFailure instanceof SupplierCartRefusedError
          ? new SupplierCartRefusedError(unconfirmed, writeFailure.portalMessage)
          : new Error(unconfirmed, { cause: writeFailure })
      }
      if (article) {
        const confirmed = after.controls.get(id)
        if (
          !confirmed ||
          confirmed.conditionnement !== article.lot ||
          Math.round(confirmed.priceHt * confirmed.conditionnement * 100) !==
            Math.round(article.priceHt! * 100)
        ) {
          throw new Error(
            'Le prix du conditionnement Easy CMD a changé pendant l’ajout. Vérifie le panier.'
          )
        }
      }
      return (await drafts.completeRemoval(account, after, authorizeWrite)).cart
    }
  }
  return {
    cart,
    openOrderPortal: async (account: string, assertCurrent: () => void) => {
      assertCurrent()
      let path: string = easyCmdOrderPaths.pending
      try {
        path = easyCmdDraftPath((await readDraft(account)).draftId)
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
      }
      assertCurrent()
      await transport.openCheckout({ cartUrl: new URL(path, origin).href }, assertCurrent)
      return { status: 'opened' as const }
    },
    openCheckout: async (account: string, assertCurrent: () => void) => {
      assertCurrent()
      const draft = await readDraft(account)
      if (!draft.draftId || !draft.cart.lines.length) {
        throw new Error('Le panier Easy CMD est vide.')
      }
      assertCurrent()
      return transport.openCheckout(
        { cartUrl: new URL(easyCmdDraftPath(draft.draftId), origin).href },
        assertCurrent
      )
    }
  }
}
