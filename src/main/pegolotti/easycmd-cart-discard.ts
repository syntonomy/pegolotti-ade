import type { SupplierPortalSession } from './supplier-portal-session'
import { easyCmdCartPaths, type EasyCmdDraftForm } from './easycmd-cart-reader'
import { easyCmdLoginPath } from './easycmd-catalogue-reader'
import { parseConnectorHtml, requireSupplierResponse } from './declarative-supplier-response'
import { easyCmdOrderPaths } from './easycmd-order-list-pages'
import { readEasyCmdOrders } from './easycmd-order-reader'
import { attribute, elements } from './supplier-html'

export async function discardEmptyEasyCmdDraft(
  origin: string,
  draftId: string,
  transport: Pick<SupplierPortalSession, 'read' | 'postCart'>,
  verify: () => Promise<EasyCmdDraftForm>,
  authorizeWrite?: () => void | Promise<void>
): Promise<void> {
  const listing = new URL(easyCmdOrderPaths.pending, origin)
  const response = await transport.read(listing.href)
  requireSupplierResponse(response, new URL(easyCmdLoginPath, origin))
  if (
    response.url !== listing.href ||
    !/^text\/html\b/iu.test(response.headers.get('content-type') ?? '')
  ) {
    throw new Error('La liste des brouillons Easy CMD ne peut pas être vérifiée.')
  }
  const document = parseConnectorHtml(await response.text())
  const forms = elements(
    document,
    (node) =>
      node.tagName === 'form' &&
      attribute(node, 'method')?.toLowerCase() === 'post' &&
      URL.parse(attribute(node, 'action') ?? '', listing)?.href ===
        new URL(easyCmdCartPaths.discard, origin).href
  ).filter(
    (form) =>
      elements(
        form,
        (node) =>
          node.tagName === 'input' &&
          attribute(node, 'name') === 'idCommande' &&
          attribute(node, 'value') === draftId
      ).length === 1
  )
  const [form] = forms
  if (!form || forms.length !== 1) {
    throw new Error('Le formulaire d’annulation du brouillon créé par Pegolotti est indisponible.')
  }
  const body = new URLSearchParams()
  for (const name of ['__RequestVerificationToken', '_idCommandeToken', 'idCommande']) {
    const [field, ...others] = elements(
      form,
      (node) => node.tagName === 'input' && attribute(node, 'name') === name
    )
    const value = field && attribute(field, 'value')
    if (!field || others.length || attribute(field, 'type') !== 'hidden' || !value) {
      throw new Error('Le formulaire d’annulation Easy CMD a changé.')
    }
    body.set(name, value)
  }
  const current = await verify()
  if (current.draftId !== draftId || current.cart.lines.length) {
    throw new Error('Le brouillon a changé avant son annulation.')
  }
  await authorizeWrite?.()
  const discarded = await transport.postCart(easyCmdCartPaths.discard, body)
  requireSupplierResponse(discarded, new URL(easyCmdLoginPath, origin))
  const { orders } = await readEasyCmdOrders(origin, (path) => transport.read(path), {
    readDetails: false,
    validatedPages: 'first'
  })
  if (orders.some(({ reference }) => Number(reference.slice(2)) === Number(draftId))) {
    throw new Error('L’annulation du brouillon Easy CMD reste à vérifier sur le portail.')
  }
}
