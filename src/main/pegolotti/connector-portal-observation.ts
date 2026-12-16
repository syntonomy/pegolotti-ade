import type { Root } from 'hast'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import { isEasyCmdCatalogueHome } from './easycmd-catalogue-reader'
import { isEasyCmdOrderDetail } from './easycmd-order-detail'
import { easyCmdOrderListPage } from './easycmd-order-list-pages'
import {
  describeConnectorPortalDocument,
  describeConnectorPortalPublicSites,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-evidence'
import { isConnectorDocumentReadPath, isConnectorSignInPath } from './connector-portal-route-policy'
import { describeConnectorPortalScripts } from './connector-portal-script-evidence'
import { attribute, elements, parseHtml } from './supplier-html'
import { frontendAccount } from './odoo-html'
import {
  isSupplierPortalSessionBounce,
  SupplierPortalRedirectError
} from './supplier-portal-http-request'
import {
  ConnectorPortalDataReply,
  ConnectorPortalObservationRedirectError
} from './connector-portal-observation-errors'
import { isConnectorSideEffectGet } from './connector-portal-side-effect-address'
import { withObservedDocumentRead } from './connector-portal-document-read'
import { SupplierPortalContractError } from './supplier-failure-log'
import { connectorReadHttpRefusal } from './connector-portal-data-read'
import { sameSupplierOrigin, SupplierPortalSession } from './supplier-portal-session'
import {
  supplierPortalLoginObservation,
  supplierPortalSignOutPath as signOutPath,
  supplierPortalSignOutQuery as signOutQuery
} from './supplier-portal-login-observation'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import {
  connectorAuthorizationPath,
  connectorPathKey,
  connectorSiteUrl,
  describeConnectorSiteLinks,
  recordConnectorObservedPage,
  type ConnectorSiteLink
} from './connector-portal-origin-scope'
import { createConnectorReferencedHosts } from './connector-portal-referenced-hosts'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'

export type { PegolottiConnectorPortalEvidence } from './connector-portal-evidence'

const maxEvidenceBytes = 4 * 1024 * 1024
// A JSON API must not answer 406, nor a single-page host its HTML shell, to a data address.
const builderAccept = 'text/html, application/json, application/pdf, */*;q=0.8'

export {
  ConnectorPortalAgentActionError,
  ConnectorPortalObservationRedirectError
} from './connector-portal-observation-errors'

export function includeConnectorLoginPublicSites(
  evidence: PegolottiConnectorPortalEvidence,
  loginSites: PegolottiConnectorPortalEvidence['publicSites'] = []
): PegolottiConnectorPortalEvidence {
  const sites = [...evidence.publicSites, ...loginSites]
  return {
    ...evidence,
    publicSites: [...new Map(sites.map((site) => [site.origin, site])).values()].slice(0, 16)
  }
}

export const connectorLoginObservation = supplierPortalLoginObservation

function connectorPortalAuthentication(document: Root, url: URL) {
  const challenges = elements(
    document,
    (node) =>
      node.tagName === 'input' &&
      [attribute(node, 'type')?.toLowerCase(), attribute(node, 'autocomplete')?.toLowerCase()].some(
        (value) => value === 'password' || value === 'one-time-code'
      )
  )
  const signOut =
    elements(document, (node) => {
      const route = attribute(node, node.tagName === 'form' ? 'action' : 'href')
      const candidate = route && URL.parse(route, url.href)
      const target = candidate && sameSupplierOrigin(candidate.href, url.origin)
      return Boolean(
        target && (signOutPath.test(target.pathname) || target.searchParams.has(signOutQuery))
      )
    }).length > 0
  return { challenge: isConnectorSignInPath(url.pathname) || challenges.length > 0, signOut }
}

function observeConnectorPortalHtml(html: string, url: string) {
  const location = new URL(url)
  const document = parseHtml(html)
  const { challenge, signOut } = connectorPortalAuthentication(document, location)
  if (challenge) {
    return {
      challenge,
      signOut,
      publicSites: describeConnectorPortalPublicSites(document, location)
    }
  }
  const observed = describeConnectorPortalDocument(document, location)
  const scripts = describeConnectorPortalScripts(document, location)
  if (scripts.length > 0) {
    observed.evidence.scripts = scripts
  }
  if (isEasyCmdCatalogueHome(document, location)) {
    observed.evidence.catalogueProtocol = 'easycmd'
  }
  return {
    challenge,
    signOut,
    ...observed,
    siteLinks: describeConnectorSiteLinks(document, location),
    odooAccount: frontendAccount(document) !== null
  }
}

export function createConnectorObservationSession({
  profileId,
  name,
  origin,
  portal,
  passive,
  documentOnly = passive === true,
  storedCredential
}: {
  profileId: string
  name: string
  origin: string
  portal: string
  passive?: true
  documentOnly?: boolean
  storedCredential?: SupplierPortalSessionOptions['storedCredential']
}) {
  const url = sameSupplierOrigin(portal, origin)
  if (!url || url.search || url.hash) {
    throw new Error('L’adresse officielle du portail est invalide.')
  }
  const home = isConnectorSignInPath(url.pathname) ? '/' : url.pathname
  const paths = new Set([home, '/'])
  const blockedPaths = new Set<string>()
  const formReadPaths = new Set<string>()
  const scriptPages = new Map<string, string>()
  const documentReads = new Map<string, number>()
  const prestaBrowsePaths = new Set<string>()
  const capabilityEvidence = new Map<string, ConnectorCapabilityEvidence>()
  const siteLinks = new Map<string, ConnectorSiteLink[]>()
  const hosts = createConnectorReferencedHosts(origin)
  const policy = {
    partition: pegolottiConnectorIdForOrigin(origin),
    name,
    origin,
    loginUrl: url.href,
    formReadPaths,
    readUrl: (value: string) => {
      const target = connectorSiteUrl(value, origin) ?? (documentOnly ? null : hosts.url(value))
      if (!target || target.hash) {
        return null
      }
      const key = connectorPathKey(origin, target)
      // The root of any origin of the supplier's site is a reading seed.
      if (target.pathname === '/' && !target.search) {
        return target
      }
      if (isConnectorSignInPath(target.pathname)) {
        const returned =
          target.searchParams.get('ReturnUrl') ?? target.searchParams.get('returnUrl')
        return !target.search ||
          (target.searchParams.size === 1 &&
            returned &&
            sameSupplierOrigin(returned, target.origin))
          ? target
          : null
      }
      if (documentReads.has(target.href)) {
        return target
      }
      if (!documentOnly) {
        // A browse page the shop itself listed keeps its name, even one that reads like an action.
        if (target.origin === origin && prestaBrowsePaths.has(target.pathname + target.search)) {
          return blockedPaths.has(key.toLowerCase()) ? null : target
        }
        // The agent reads any address of the site; only writes, sign-outs and validations stay closed.
        // A link the site itself marks as non-GET is its own write declaration.
        return connectorAuthorizationPath.test(target.pathname) ||
          isConnectorSideEffectGet(target) ||
          blockedPaths.has(key.toLowerCase())
          ? null
          : target
      }
      return !target.search &&
        (scriptPages.has(key) ||
          (paths.has(key) && isConnectorDocumentReadPath(target.pathname))) &&
        !blockedPaths.has(key.toLowerCase())
        ? target
        : null
    },
    referencedReadOrigin: hosts.has,
    ...(!documentOnly && { followReadRedirect: hosts.redirect })
  }
  const session = new SupplierPortalSession(profileId, policy, { passive, storedCredential })
  return {
    session,
    origin,
    home,
    paths,
    blockedPaths,
    formReadPaths,
    scriptPages,
    documentReads,
    prestaBrowsePaths,
    capabilityEvidence,
    siteLinks,
    hosts,
    referencedOrigins: hosts.origins,
    reference: hosts.reference,
    readable: (value: string) => policy.readUrl(value) !== null
  }
}

async function readObservedHtml(session: SupplierPortalSession, origin: string, path: string) {
  const reply = await session
    .read(new URL(path, origin).href, builderAccept)
    .catch((error: unknown) => {
      if (error instanceof SupplierPortalRedirectError) {
        throw new ConnectorPortalObservationRedirectError(
          error.reason,
          isSupplierPortalSessionBounce(error),
          error.target
        )
      }
      throw error
    })
  if (!reply.ok) {
    throw await connectorReadHttpRefusal(reply)
  }
  const contentType = reply.headers.get('content-type') ?? ''
  const bytes = await reply.arrayBuffer()
  if (!/^(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType)) {
    throw new ConnectorPortalDataReply({ url: reply.url, status: reply.status, contentType, bytes })
  }
  if (bytes.byteLength > maxEvidenceBytes) {
    throw new SupplierPortalContractError(
      'Cette page dépasse 4 Mo en lecture simple : lis-la avec pageRendue, ou par tranches avec script et scriptOffset.'
    )
  }
  return { html: new TextDecoder().decode(bytes), url: reply.url, redirected: reply.redirected }
}

export async function observeConnectorPortalPage(
  session: ReturnType<typeof createConnectorObservationSession>,
  origin: string,
  path: string,
  isCurrent: () => boolean
) {
  if (!isCurrent()) {
    throw new Error('La session du portail a changé.')
  }
  const { html, url } = await readObservedHtml(session.session, origin, path)
  // A redirect to another origin of the site is followed: evidence belongs to the origin that answered.
  const answered = new URL(url).origin
  const observed = observeConnectorPortalHtml(html, url)
  if (isCurrent() && 'evidence' in observed) {
    recordConnectorObservedPage(session, answered, observed)
  }
  return { ...observed, origin: answered }
}

export async function readConnectorOrderDocument(
  observation: ReturnType<typeof createConnectorObservationSession>,
  url: URL,
  isCurrent: () => boolean
): Promise<Root> {
  if (!isCurrent()) {
    throw new Error('La session du portail a changé.')
  }
  if (
    !sameSupplierOrigin(url.href, observation.origin) ||
    url.hash ||
    !(easyCmdOrderListPage(url) !== null || isEasyCmdOrderDetail(url))
  ) {
    throw new Error('Cette page ne fait pas partie des lectures de commande autorisées.')
  }
  return withObservedDocumentRead(observation, url, async () => {
    const page = await readObservedHtml(observation.session, url.origin, url.href)
    const document = parseHtml(page.html)
    if (
      !isCurrent() ||
      page.redirected ||
      page.url !== url.href ||
      connectorPortalAuthentication(document, url).challenge
    ) {
      throw new Error('Le portail de commandes doit être vérifié à nouveau.')
    }
    return document
  })
}
