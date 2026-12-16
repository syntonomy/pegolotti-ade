import { isConnectorOrderSubmissionVerb } from '../../shared/pegolotti-connector-order-submission'
import { isConnectorSideEffectPath } from './connector-portal-route-policy'
import {
  supplierPortalSignOutPath,
  supplierPortalSignOutQuery
} from './supplier-portal-login-observation'

const staticAsset = /\.(?:m?js|map|css|json|png|jpe?g|svg|webp|gif|pdf)$/i
const versionKey = /^(?:v|ver|version|t|ts|_|hash|h|rev|cb)$/i
const cartFolder = /(?:^|\/)(?:cart|basket|panier|checkout|orders?|commandes?)(?:\/|$)/i
const writeKeyWord =
  /^(?:add|remove|delete|update|reorder|empty|clear|ajouter|supprimer|vider|logout|logoff|signout|signoff)$/i
const routeKey = /^(?:action|operation|method|command|route|controller|do|task|cmd|op)$/i
const orderAction = /^(?:passer|envoyer|valider|confirmer)[-_]?(?:la[-_]?)?commande$/i

function words(key: string): string[] {
  return key
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
}

function writeKey(key: string): boolean {
  const parts = words(key)
  return (
    parts.some((word) => writeKeyWord.test(word)) ||
    /^(?:sign|log)(?:out|off)$/i.test(parts.join('')) ||
    // `submit_search` is a search form; `submitReorder` or `submit` alone is a write.
    (parts.some((word) => /^submit$/i.test(word)) &&
      !parts.some((word) => /^(?:search|filter|recherche|query)$/i.test(word)))
  )
}

function sideEffectAsset(url: URL): boolean {
  const path = url.pathname.replace(staticAsset, '')
  const keys = [...url.searchParams.keys()]
  const versioned = keys.length === 0 || (keys.length === 1 && versionKey.test(keys[0]!))
  // A bundle named `checkout.js` is code; `/cart/clear.js` is a storefront action.
  return (
    isConnectorSideEffectPath(path) &&
    (!versioned || cartFolder.test(path.slice(0, path.lastIndexOf('/'))))
  )
}

function sideEffectRoute(route: string): boolean {
  return (
    isConnectorSideEffectPath(route) ||
    supplierPortalSignOutPath.test(route) ||
    isConnectorOrderSubmissionVerb(route)
  )
}

/** The only GET addresses ADE never calls for the agent: a write, a sign-out or an order validation. */
export function isConnectorSideEffectGet(url: URL): boolean {
  if (
    (staticAsset.test(url.pathname) ? sideEffectAsset(url) : sideEffectRoute(url.pathname)) ||
    supplierPortalSignOutPath.test(url.pathname) ||
    url.searchParams.has(supplierPortalSignOutQuery) ||
    // A fragment routes a single-page shop: `#/logout` acts like the path it names.
    (/^#!?\//.test(url.hash) && sideEffectRoute(url.hash.replace(/^#!?/, '').split('?')[0]!))
  ) {
    return true
  }
  for (const [key, value] of url.searchParams) {
    if (
      writeKey(key) ||
      isConnectorOrderSubmissionVerb(key + value) ||
      (routeKey.test(key) && (isConnectorSideEffectPath(value) || orderAction.test(value)))
    ) {
      return true
    }
  }
  return false
}
