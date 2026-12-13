import type { Root } from 'hast'
import { declarativeSupplierFingerprint } from './declarative-supplier-payloads'
import { parseConnectorHtml } from './declarative-supplier-response'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalContextError, SupplierPortalContractError } from './supplier-failure-log'
import { attribute, elements, hasClass, textContent } from './supplier-html'
import { easyCmdCataloguePaths, easyCmdExactPath } from './easycmd-portal-paths'

const catalogueId = /^[A-Za-z0-9_-]{1,64}$/

export function isEasyCmdCatalogueHome(document: Root, pageUrl: URL): boolean {
  const links = elements(document, (node) => node.tagName === 'a')
  const brand = links.some(
    (node) =>
      hasClass(node, 'navbar-brand') &&
      attribute(node, 'href') === '/' &&
      /^easy\s+cmd\b/i.test(textContent(node))
  )
  return (
    brand &&
    links.some((node) => {
      const href = attribute(node, 'href')
      return href !== null && easyCmdExactPath(href, pageUrl.origin, easyCmdCataloguePaths.entry)
    })
  )
}

export function readEasyCmdAccount(document: Root, origin: string) {
  const [client, ...otherClients] = elements(
    document,
    (node) => attribute(node, 'id') === 'clientID'
  )
  const clientId = client && attribute(client, 'value')
  if (!client || otherClients.length || !clientId || !catalogueId.test(clientId)) {
    throw new SupplierPortalContractError('Le compte client Easy CMD est illisible.')
  }
  return { clientId, accountKey: declarativeSupplierFingerprint(origin, clientId) }
}

function hasPasswordField(document: Root): boolean {
  return (
    elements(
      document,
      (node) => node.tagName === 'input' && attribute(node, 'type')?.toLowerCase() === 'password'
    ).length > 0
  )
}

// Only the real sign-in page means an expired session; any other page is a repairable change.
export function readEasyCmdPreparation(
  html: string,
  origin: string,
  url: string
): { clientId: string; accountKey: string } {
  const document = parseConnectorHtml(html)
  if (!easyCmdExactPath(url, origin, easyCmdCataloguePaths.preparation)) {
    if (hasPasswordField(document)) {
      throw new SupplierLoginRequired('Le compte Easy CMD doit être vérifié à nouveau.')
    }
    throw new SupplierPortalContractError(
      'Easy CMD a renvoyé une page inattendue au lieu de la préparation de commande.'
    )
  }
  const account = readEasyCmdAccount(document, origin)
  const byId = (id: string) => elements(document, (node) => attribute(node, 'id') === id)
  const script = elements(document, (node) => {
    const src = node.tagName === 'script' ? attribute(node, 'src') : null
    const url = src && URL.parse(src, origin)
    return Boolean(
      url &&
      url.origin === origin &&
      url.pathname === easyCmdCataloguePaths.script &&
      !url.username &&
      !url.password &&
      !url.hash &&
      [...url.searchParams.keys()].every((key) => key === 'version')
    )
  })
  if (byId('modalDesFamilles').length !== 1 || script.length !== 1) {
    throw new SupplierPortalContextError('Le sélecteur de familles Easy CMD est indisponible.')
  }
  const [order, ...otherOrders] = byId('idCommande_text')
  if (
    !order ||
    otherOrders.length ||
    order.tagName !== 'input' ||
    attribute(order, 'type') !== 'text' ||
    attribute(order, 'value') !== 'CM000000'
  ) {
    throw new SupplierPortalContextError('Le portail Easy CMD ne présente pas une commande vierge.')
  }
  return account
}
