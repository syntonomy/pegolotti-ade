import { getDomain } from 'tldts'
import * as z from 'zod'
import { pegolottiConnectorIdentity } from './pegolotti-connector-identity'
import { linkedPagePath } from './pegolotti-connector-routes'

const origin = pegolottiConnectorIdentity.origin

// Built-in routes a linked shop may serve; cart writes follow the cart's origin.
export const connectorLinkedRouteRoles = ['account', 'catalogue', 'orders', 'cart'] as const
export type ConnectorLinkedRouteRole = (typeof connectorLinkedRouteRoles)[number]

export function isConnectorLinkedRouteRole(role: string): role is ConnectorLinkedRouteRole {
  return connectorLinkedRouteRoles.some((candidate) => candidate === role)
}

/** Adds the same-site shops of the verified account, read under the primary origin's partition. */
export const pegolottiConnectorSiteIdentity = {
  ...pegolottiConnectorIdentity,
  linkedOrigins: z.array(origin).min(1).max(4).optional(),
  // The signed-in page each linked shop was admitted from: the only page its sign-in relay opens.
  linkedEntries: z.array(linkedPagePath).min(1).max(4).optional(),
  // Same-site identity hosts the relay may cross; never read by the connector itself.
  identityOrigins: z.array(origin).min(1).max(8).optional(),
  routeOrigins: z
    .strictObject({ account: origin, catalogue: origin, orders: origin, cart: origin })
    .partial()
    .optional()
}

// Same-site hosts serving files, payments or sign-in are never a shop, even as cdn-eu or auth-fr.
const serviceLabelPart =
  /^(?:cdn|static|assets?|media|medias|img|images?|files?|downloads?|cache|res|resources?|pay|payments?|paiements?|checkout|billing|secure|idam|idp|iam|sso|auth\w*|oauth|login|signin|identity|identite|cas|accounts?|s3)\d*$/i

export function isConnectorServiceHost(hostname: string): boolean {
  const site = getDomain(hostname, { allowPrivateDomains: true })
  const labels = site ? hostname.slice(0, -site.length).split('.').filter(Boolean) : []
  return labels.some((label) => label.split('-').some((part) => serviceLabelPart.test(part)))
}

type LinkedSiteManifest = {
  origin: string
  linkedOrigins?: readonly string[]
  linkedEntries?: readonly string[]
  identityOrigins?: readonly string[]
  routeOrigins?: Partial<Record<ConnectorLinkedRouteRole, string | undefined>>
}

/** Origin serving a built-in route: a declared linked shop, else the connector's origin. */
export function connectorRouteOrigin(
  manifest: LinkedSiteManifest,
  role: ConnectorLinkedRouteRole | 'cartMutation'
): string {
  return manifest.routeOrigins?.[role === 'cartMutation' ? 'cart' : role] ?? manifest.origin
}

/** A route's request address: bare on the connector's origin, absolute on a linked shop. */
export function connectorRouteAddress(
  manifest: LinkedSiteManifest,
  role: ConnectorLinkedRouteRole | 'cartMutation',
  path: string
): string {
  const routeOrigin = connectorRouteOrigin(manifest, role)
  return routeOrigin === manifest.origin ? path : new URL(path, routeOrigin).href
}

export function validateConnectorLinkedOrigins(
  manifest: LinkedSiteManifest & {
    mode?: string
    prestashopAccount?: true
    prestashopDocuments?: true
    prestashopCatalogue?: unknown
    prestashopCart?: true
    checkout?: { state: string }
    programs?: Partial<Record<ConnectorLinkedRouteRole, unknown>>
  },
  context: z.RefinementCtx
): void {
  const issue = (path: (string | number)[], message: string) =>
    context.addIssue({ code: 'custom', path, message })
  const site = (value: string) => {
    const host = URL.parse(value)?.hostname
    return host === undefined ? null : getDomain(host, { allowPrivateDomains: true })
  }
  const primary = site(manifest.origin)
  const linked = manifest.linkedOrigins ?? []
  linked.forEach((value, index) => {
    if (
      value === manifest.origin ||
      linked.indexOf(value) !== index ||
      !primary ||
      site(value) !== primary ||
      isConnectorServiceHost(new URL(value).hostname)
    ) {
      issue(
        ['linkedOrigins', index],
        'Une boutique liée est une autre origine du même domaine que l’origine du connecteur, jamais un hôte de fichiers, de paiement ou d’identité.'
      )
    }
  })
  const entryOrigins = (manifest.linkedEntries ?? []).map((entry) => URL.parse(entry)?.origin ?? '')
  entryOrigins.forEach((value, index) => {
    if (!linked.includes(value) || entryOrigins.indexOf(value) !== index) {
      issue(
        ['linkedEntries', index],
        'Une page d’entrée appartient à une seule boutique déclarée dans linkedOrigins.'
      )
    }
  })
  manifest.identityOrigins?.forEach((value, index) => {
    if (value === manifest.origin || linked.includes(value) || site(value) !== primary) {
      issue(
        ['identityOrigins', index],
        'Un service d’identité reste un autre hôte du même domaine, distinct des boutiques.'
      )
    }
  })
  const routed = connectorLinkedRouteRoles.filter((role) => manifest.routeOrigins?.[role])
  for (const role of routed) {
    const value = manifest.routeOrigins?.[role]
    if (!value || !linked.includes(value) || !manifest.programs?.[role]) {
      issue(
        ['routeOrigins', role],
        'Une route sur une boutique liée vise une origine de linkedOrigins et passe par le script de son rôle.'
      )
    }
  }
  if (
    routed.length &&
    (manifest.mode === 'catalogue-read-only' ||
      manifest.prestashopAccount ||
      manifest.prestashopDocuments ||
      manifest.prestashopCatalogue ||
      manifest.prestashopCart ||
      (manifest.routeOrigins?.cart && manifest.checkout?.state === 'supported'))
  ) {
    issue(
      ['routeOrigins'],
      'Les protocoles PrestaShop, le mode catalogue seul et le passage en caisse restent sur l’origine du connecteur.'
    )
  }
}
