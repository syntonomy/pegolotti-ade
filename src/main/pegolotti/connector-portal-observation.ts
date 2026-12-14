import type { Root } from 'hast'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import { isEasyCmdCatalogueHome } from './easycmd-catalogue-reader'
import { isEasyCmdOrderDetail } from './easycmd-order-detail'
import { isEasyCmdInvoiceReadUrl } from './easycmd-invoice-reader'
import { easyCmdOrderListPage } from './easycmd-order-list-pages'
import {
  describeConnectorPortalDocument,
  describeConnectorPortalPublicSites,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-evidence'
import {
  isConnectorDocumentReadPath,
  isConnectorReadPath,
  isConnectorSignInPath
} from './connector-portal-route-policy'
import { describeConnectorPortalScripts } from './connector-portal-script-evidence'
import { attribute, elements, parseHtml } from './supplier-html'
import { frontendAccount } from './odoo-html'
import { SupplierPortalRedirectError } from './supplier-portal-http-request'
import { sameSupplierOrigin, SupplierPortalSession } from './supplier-portal-session'
import {
  supplierPortalLoginObservation,
  supplierPortalSignOutPath as signOutPath,
  supplierPortalSignOutQuery as signOutQuery
} from './supplier-portal-login-observation'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import { admitsConnectorCapabilityEvidence } from './connector-delivery-terms-evidence'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'

export type { PegolottiConnectorPortalEvidence } from './connector-portal-evidence'

const maxEvidenceBytes = 4 * 1024 * 1024

const redirectExplanations = {
  origin:
    'Le portail redirige vers une autre origine. Cette navigation reste hors de la session fournisseur.',
  route:
    'Le portail redirige vers une page du même site qui ne fait pas partie des liens de lecture autorisés.',
  parameters:
    'Le portail redirige vers une adresse avec des paramètres de navigation non autorisés.',
  method: 'La redirection du portail ne permet pas une lecture simple de la page.',
  limit: 'Le portail dépasse le nombre de redirections autorisé.'
}

export class ConnectorPortalObservationRedirectError extends Error {
  constructor(reason: SupplierPortalRedirectError['reason']) {
    super(redirectExplanations[reason])
  }
}

export class ConnectorPortalAgentActionError extends Error {}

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
  return { challenge, signOut, ...observed, odooAccount: frontendAccount(document) !== null }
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
  const policy = {
    partition: pegolottiConnectorIdForOrigin(origin),
    name,
    origin,
    loginUrl: url.href,
    formReadPaths,
    readUrl: (value: string) => {
      const target = sameSupplierOrigin(value, origin)
      if (!target || target.hash) {
        return null
      }
      if (isConnectorSignInPath(target.pathname)) {
        const returned =
          target.searchParams.get('ReturnUrl') ?? target.searchParams.get('returnUrl')
        return !target.search ||
          (target.searchParams.size === 1 && returned && sameSupplierOrigin(returned, origin))
          ? target
          : null
      }
      if (documentReads.has(target.href)) {
        return target
      }
      if (
        !documentOnly &&
        prestaBrowsePaths.has(target.pathname + target.search) &&
        !blockedPaths.has(target.pathname.toLowerCase())
      ) {
        return target
      }
      return !target.search &&
        (scriptPages.has(target.pathname) ||
          (paths.has(target.pathname) &&
            (documentOnly ? isConnectorDocumentReadPath : isConnectorReadPath)(target.pathname))) &&
        !blockedPaths.has(target.pathname.toLowerCase())
        ? target
        : null
    }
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
    capabilityEvidence
  }
}

async function readObservedHtml(session: SupplierPortalSession, origin: string, path: string) {
  const reply = await session.read(new URL(path, origin).href).catch((error: unknown) => {
    if (error instanceof SupplierPortalRedirectError) {
      throw new ConnectorPortalObservationRedirectError(error.reason)
    }
    throw error
  })
  if (
    !reply.ok ||
    !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(reply.headers.get('content-type') ?? '')
  ) {
    throw new Error('La page du portail ne fournit pas un document HTML lisible.')
  }
  const bytes = await reply.arrayBuffer()
  if (bytes.byteLength > maxEvidenceBytes) {
    throw new Error('La page du portail dépasse la taille de lecture autorisée.')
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
  const observed = observeConnectorPortalHtml(html, url)
  if (isCurrent() && 'evidence' in observed) {
    for (const fact of observed.evidence.capabilities ?? []) {
      if (admitsConnectorCapabilityEvidence(session.capabilityEvidence, fact)) {
        session.capabilityEvidence.set(`${fact.capability}:${fact.source}`, fact)
      }
    }
    for (const blockedPath of observed.blockedPaths ?? []) {
      session.blockedPaths.add(blockedPath)
    }
    for (const path of observed.prestaBrowsePaths ?? []) {
      session.prestaBrowsePaths.add(path)
    }
    for (const script of observed.evidence.scripts ?? []) {
      if (session.scriptPages.size >= 128) {
        break
      }
      session.scriptPages.set(script, observed.evidence.path)
    }
  }
  return observed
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

export async function readConnectorInvoiceResource(
  observation: ReturnType<typeof createConnectorObservationSession>,
  url: URL,
  isCurrent: () => boolean,
  accept?: string
) {
  if (
    !isCurrent() ||
    !isEasyCmdInvoiceReadUrl(url, observation.origin) ||
    observation.blockedPaths.has(url.pathname.toLowerCase())
  ) {
    throw new Error('Ce document ne fait pas partie des lectures autorisées.')
  }
  return withObservedDocumentRead(observation, url, () =>
    observation.session.read(url.href, accept)
  )
}

export async function withObservedDocumentRead<T>(
  observation: ReturnType<typeof createConnectorObservationSession>,
  url: URL,
  read: () => Promise<T>
): Promise<T> {
  const refs = observation.documentReads
  refs.set(url.href, (refs.get(url.href) ?? 0) + 1)
  try {
    return await read()
  } finally {
    const remaining = (refs.get(url.href) ?? 1) - 1
    if (remaining > 0) {
      refs.set(url.href, remaining)
    } else {
      refs.delete(url.href)
    }
  }
}
