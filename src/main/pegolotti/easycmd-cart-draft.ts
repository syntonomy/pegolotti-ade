import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierPortalSession } from './supplier-portal-session'
import { SupplierLoginRequired } from './supplier-adapter'
import { easyCmdLoginPath, type createEasyCmdCatalogueReader } from './easycmd-catalogue-reader'
import type { createEasyCmdCartSelection } from './easycmd-cart-selection'
import {
  easyCmdDraftPath,
  readEasyCmdDraftForm,
  type EasyCmdDraftForm
} from './easycmd-cart-reader'
import { requireSupplierResponse } from './declarative-supplier-response'
import { readEasyCmdOrders } from './easycmd-order-reader'
import { discardEmptyEasyCmdDraft } from './easycmd-cart-discard'

export type EasyCmdDraftDiscarded = (accountKey: string, orderId: string) => Promise<void>

export function easyCmdDraftContext(draft: EasyCmdDraftForm) {
  const prices = createHash('sha256')
    .update(
      JSON.stringify(
        [...draft.controls.values()]
          .filter(({ line }) => line.quantity > 0)
          .map(({ line, priceHt, conditionnement, unit }) => [
            line.id,
            priceHt,
            conditionnement,
            unit
          ])
          .sort()
      )
    )
    .digest('hex')
  const cartIdentity = draft.draftId ?? 'new'
  return {
    cart: draft.cart,
    cartIdentity,
    contextKey: ['easycmd', draft.accountKey, cartIdentity, prices],
    establishment: 'Compte fournisseur vérifié'
  }
}

export function createEasyCmdDraftAccess(
  supplierId: PegolottiLiveSupplierId,
  origin: string,
  transport: Pick<SupplierPortalSession, 'read' | 'postCart'>,
  reader: Pick<ReturnType<typeof createEasyCmdCatalogueReader>, 'verifyAccount'>,
  selection: ReturnType<typeof createEasyCmdCartSelection>,
  onDiscarded?: EasyCmdDraftDiscarded,
  preserveEmptyOrderDraft?: string
) {
  const initialEmpty = new Map<string, boolean>()
  const key = (account: string, id: string) => JSON.stringify([account, id])
  async function requireAccount(account: string) {
    if ((await reader.verifyAccount()) !== account) {
      throw new SupplierLoginRequired('Le compte Easy CMD a changé.')
    }
  }
  async function read(account: string): Promise<EasyCmdDraftForm> {
    await requireAccount(account)
    const selected = await selection.read(account)
    const url = new URL(easyCmdDraftPath(selected), origin)
    let draft: EasyCmdDraftForm
    try {
      const response = await transport.read(url.href)
      requireSupplierResponse(response, new URL(easyCmdLoginPath, origin))
      if (
        response.url !== url.href ||
        response.redirected ||
        !/^text\/html\b/iu.test(response.headers.get('content-type') ?? '')
      ) {
        throw new Error('Le formulaire du brouillon Easy CMD sélectionné est indisponible.')
      }
      draft = readEasyCmdDraftForm(await response.text(), url, supplierId)
    } catch (error) {
      if (!selected) {
        throw error
      }
      const history = await readEasyCmdOrders(origin, (path) => transport.read(path), {
        readDetails: false,
        validatedPages: 'first'
      })
      await requireAccount(account)
      if (
        history.orders.some(
          ({ reference, status }) =>
            Number(reference.slice(2)) === Number(selected) && status === 'Validée'
        ) &&
        (await selection.read(account)) === selected
      ) {
        await selection.save(account, null)
        initialEmpty.delete(key(account, selected))
        return read(account)
      }
      throw new Error(
        'Le brouillon Easy CMD sélectionné n’est plus modifiable. Ouvre le portail pour vérifier les commandes en attente et validées.',
        { cause: error }
      )
    }
    if (draft.accountKey !== account) {
      throw new SupplierLoginRequired('Le compte du brouillon Easy CMD a changé.')
    }
    if (draft.draftId !== selected) {
      throw new Error('Le brouillon Easy CMD sélectionné a changé.')
    }
    if (selected && !initialEmpty.has(key(account, selected))) {
      initialEmpty.set(
        key(account, selected),
        selected === preserveEmptyOrderDraft || draft.cart.lines.length === 0
      )
    }
    return draft
  }
  async function discard(
    account: string,
    id: string,
    authorizeWrite?: () => void | Promise<void>
  ): Promise<EasyCmdDraftForm> {
    await discardEmptyEasyCmdDraft(origin, id, transport, () => read(account), authorizeWrite)
    await requireAccount(account)
    if ((await selection.read(account)) !== id) {
      throw new Error('Le brouillon Easy CMD sélectionné a changé après son annulation.')
    }
    if (onDiscarded) {
      await authorizeWrite?.()
      await onDiscarded(account, `CM${id.padStart(6, '0')}`)
    }
    await selection.save(account, null)
    initialEmpty.delete(key(account, id))
    return read(account)
  }
  return {
    read,
    async completeRemoval(
      account: string,
      draft: EasyCmdDraftForm,
      authorizeWrite?: () => void | Promise<void>
    ) {
      const id = draft.draftId
      // An existing empty draft is part of the baseline and survives a reversible probe.
      if (id && !draft.cart.lines.length && initialEmpty.get(key(account, id)) === false) {
        return discard(account, id, authorizeWrite)
      }
      return draft
    },
    /** Discards the empty pending order Pegolotti selected, once it is no longer wanted. */
    async discardEmpty(
      account: string,
      contextKey: readonly (string | null)[],
      authorizeWrite?: () => void | Promise<void>
    ) {
      const draft = await read(account)
      const id = draft.draftId
      if (
        !id ||
        draft.cart.lines.length ||
        id === preserveEmptyOrderDraft ||
        JSON.stringify(easyCmdDraftContext(draft).contextKey) !== JSON.stringify(contextKey)
      ) {
        throw new Error('Le brouillon Easy CMD à annuler a changé.')
      }
      return (await discard(account, id, authorizeWrite)).cart
    }
  }
}
