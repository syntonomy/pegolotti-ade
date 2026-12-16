import { getDomain } from 'tldts'
import * as z from 'zod'
import { pegolottiConnectorIdentity } from './pegolotti-connector-identity'
import { linkedPagePath } from './pegolotti-connector-routes'

const origin = pegolottiConnectorIdentity.origin

// Built-in routes another origin of the site may serve; cart writes follow the cart's origin.
export const connectorLinkedRouteRoles = ['account', 'catalogue', 'orders', 'cart'] as const
export type ConnectorLinkedRouteRole = (typeof connectorLinkedRouteRoles)[number]

export function isConnectorLinkedRouteRole(role: string): role is ConnectorLinkedRouteRole {
  return connectorLinkedRouteRoles.some((candidate) => candidate === role)
}

/** Adds the other https origins of the supplier's site the connector reads, under the same partition. */
export const pegolottiConnectorSiteIdentity = {
  ...pegolottiConnectorIdentity,
  linkedOrigins: z.array(origin).min(1).max(16).optional(),
  // Legacy, unused: still accepted so delivered manifests keep parsing.
  linkedEntries: z.array(linkedPagePath).min(1).max(4).optional(),
  identityOrigins: z.array(origin).min(1).max(8).optional(),
  routeOrigins: z
    .strictObject({ account: origin, catalogue: origin, orders: origin, cart: origin })
    .partial()
    .optional()
}

type LinkedSiteManifest = {
  origin: string
  linkedOrigins?: readonly string[]
  routeOrigins?: Partial<Record<ConnectorLinkedRouteRole, string | undefined>>
}

/** Origin serving a built-in route: a declared linked origin, else the connector's origin. */
export function connectorRouteOrigin(
  manifest: LinkedSiteManifest,
  role: ConnectorLinkedRouteRole | 'cartMutation'
): string {
  return manifest.routeOrigins?.[role === 'cartMutation' ? 'cart' : role] ?? manifest.origin
}

/** A route's request address: bare on the connector's origin, absolute on a linked origin. */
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
      site(value) !== primary
    ) {
      issue(
        ['linkedOrigins', index],
        'Une origine liée est une autre origine https du même domaine que le connecteur.'
      )
    }
  })
  const routed = connectorLinkedRouteRoles.filter((role) => manifest.routeOrigins?.[role])
  for (const role of routed) {
    const value = manifest.routeOrigins?.[role]
    if (!value || !linked.includes(value) || !manifest.programs?.[role]) {
      issue(
        ['routeOrigins', role],
        'Une route sur une autre origine du site vise une origine de linkedOrigins et passe par le script de son rôle.'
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
