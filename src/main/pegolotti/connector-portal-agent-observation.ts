import type { SupplierPortalRenderedRequest } from '../../shared/supplier-portal-rendered-observation'
import {
  portals,
  portalKey,
  current,
  release,
  prepareConnectorPortal,
  hasVerifiedSession
} from './connector-portal-registry'
import { certifyObservedSupplierDestination } from './supplier-login-commercial-destination'
import {
  discoverPublicSupplierPortal,
  probePublicSupplierDestination
} from './connector-public-portal-discovery'
import { sameSupplierOrigin } from './supplier-portal-session'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { ConnectorPortalAgentActionError } from './connector-portal-observation'
import { observeConnectorDeliveryTerms } from './connector-delivery-terms-evidence'
import { connectorPathKey, connectorSiteUrl } from './connector-portal-origin-scope'

const renderedRefusals: Readonly<Record<string, string>> = {
  supplier_observation_reference_unavailable:
    'Cette référence de page rendue n’existe plus : rouvre la page avec pageRendue={action:"ouvrir",chemin:"…"} puis utilise une référence de ce nouveau résultat.',
  supplier_observation_address_refused:
    'Adresse refusée : utilise une adresse https du site du fournisseur déjà observée dans un lien, ou la racine d’une de ses origines.',
  supplier_observation_search_invalid:
    'Ce texte de recherche est refusé : utilise un texte simple de 160 caractères au plus.',
  supplier_observation_busy:
    'Une autre page rendue est en cours de lecture : attends son résultat.',
  supplier_observation_sign_in_busy:
    'ADE n’a pas pu suivre la redirection de cette page : la fenêtre de connexion du propriétaire est ouverte, ou une autre page du portail est en cours de lecture. Ce n’est pas une demande d’identifiants ; relis la page une fois la fenêtre fermée.',
  supplier_observation_sign_in_failed:
    'La page redirige hors des pages de lecture et ADE n’a pas pu suivre cette redirection (délai dépassé, erreur réseau ou adresse refusée). Ce n’est pas une demande d’identifiants : ouvre un autre lien observé ou la racine de cette origine, ou termine en indiquant cette page et cette raison.'
}

export async function inspectConnectorPublicPortal(
  profileId: string,
  taskId: string,
  action: { siteRef?: string; select?: boolean; observedAddress?: string },
  signal: AbortSignal,
  isCurrent: () => boolean
) {
  let entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry) || !isCurrent() || signal.aborted) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  if (action.select && (hasVerifiedSession(entry) || (entry.login && entry.sawChallenge))) {
    throw new ConnectorPortalAgentActionError(
      'La connexion est en cours ou déjà vérifiée. Termine ou ferme la fenêtre de connexion avant de changer de destination.'
    )
  }
  const active = entry
  const owns = () => current(active) && isCurrent() && !signal.aborted
  const candidate =
    action.siteRef &&
    active.commercial &&
    certifyObservedSupplierDestination(active.commercial, action.siteRef)
  if (action.siteRef && !candidate) {
    throw new ConnectorPortalAgentActionError(
      'Cette destination ne figure pas dans les liens observés de la tâche.'
    )
  }
  if (action.select) {
    if (!candidate || !owns() || !active.input.onDestinationSelected) {
      throw new ConnectorPortalAgentActionError('Sélectionne une destination commerciale observée.')
    }
    active.input.onDestinationSelected(candidate)
    const input = { ...active.input, origin: candidate.origin, portal: candidate.url }
    release(active)
    entry = prepareConnectorPortal(input)
    if (!entry || !isCurrent() || signal.aborted) {
      throw new ConnectorPortalAgentActionError('La demande a changé.')
    }
    entry.commercial = active.commercial
    return { selected: true, origin: entry.origin, portal: input.portal }
  }
  const result = action.observedAddress
    ? await probePublicSupplierDestination({
        seedUrl: active.input.portal,
        targetUrl: action.observedAddress,
        signal,
        isCurrent: owns
      })
    : await discoverPublicSupplierPortal({
        initialUrl: candidate ? candidate.url : active.input.portal,
        signal,
        isCurrent: owns
      })
  if (!owns()) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  const candidates = [...(active.commercial?.candidates ?? []), ...result.candidates]
  active.commercial = {
    ...result,
    candidates: [...new Map(candidates.map((c) => [c.siteRef, c])).values()].slice(0, 64)
  }
  const probed =
    result.status === 'certified' && result.candidates.find((c) => c.url === result.entryUrl)
  // Before sign-in a certified probe may become the destination; afterwards its pages are simply read.
  return probed && !hasVerifiedSession(active)
    ? {
        ...active.commercial,
        next: { sitePublic: { siteRef: probed.siteRef, selectionner: true } }
      }
    : active.commercial
}

export async function observeConnectorRenderedPortal(
  profileId: string,
  taskId: string,
  scope: string,
  request: SupplierPortalRenderedRequest,
  signal: AbortSignal,
  isCurrent: () => boolean
) {
  const entry = portals.get(portalKey(profileId, taskId))
  const owns = () => Boolean(entry && current(entry) && isCurrent() && !signal.aborted)
  if (!entry || !owns()) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  if (request.kind === 'open') {
    const url = connectorSiteUrl(request.url, entry.origin)
    const primary = url?.origin === entry.origin
    const path = url ? url.pathname + url.search : ''
    const prestaBrowse = primary && entry.prestaBrowsePaths.has(path)
    if (
      !url ||
      (url.search && !prestaBrowse) ||
      url.hash ||
      (url.pathname !== '/' &&
        !entry.paths.has(primary ? path : connectorPathKey(entry.origin, url))) ||
      (!isConnectorReadPath(url.pathname) && !prestaBrowse) ||
      entry.blockedPaths.has(connectorPathKey(entry.origin, url).toLowerCase())
    ) {
      throw new ConnectorPortalAgentActionError(
        'Cette page ne figure pas dans les liens de lecture observés. Toute origine https du site du fournisseur se lit par son adresse absolue observée.'
      )
    }
  }
  const observed = await entry.session
    .observeRenderedPage(
      request,
      {
        profileId,
        scope,
        signal,
        isCurrent: owns,
        onSignInPage: (page) => {
          entry.signInPage = page
        }
      },
      (url) => url.origin === entry.origin && entry.prestaBrowsePaths.has(url.pathname + url.search)
    )
    .catch((error: unknown) => {
      const refusal = error instanceof Error ? renderedRefusals[error.message] : undefined
      throw refusal ? new ConnectorPortalAgentActionError(refusal) : error
    })
  if (!owns()) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  const source = sameSupplierOrigin(observed.url, entry.origin)?.pathname
  if (source && observed.orderRequirements?.length) {
    entry.discovery?.recordCapabilityEvidence({
      capability: 'orderRequirements',
      state: 'verified',
      source,
      requirements: observed.orderRequirements,
      messages: Object.fromEntries(
        (observed.orderConditions ?? []).flatMap(({ id, message }) =>
          message ? [[id, message]] : []
        )
      )
    })
  }
  for (const fact of source && observed.text
    ? observeConnectorDeliveryTerms(observed.text, source).capabilities
    : []) {
    entry.discovery?.recordCapabilityEvidence(fact)
  }
  // Checkout stays on the primary origin: a page of another origin never proves it.
  if (source && observed.checkoutPath) {
    entry.discovery?.recordCapabilityEvidence({
      capability: 'checkout',
      state: 'verified',
      source: observed.checkoutPath
    })
  }
  // The page the site's own redirects ended on is readable like a link the agent observed.
  for (const address of [observed.url, ...observed.links.map((link) => link.url)]) {
    const url = connectorSiteUrl(address, entry.origin)
    if (url && !url.search && !url.hash && isConnectorReadPath(url.pathname)) {
      entry.paths.add(connectorPathKey(entry.origin, url))
    }
  }
  return observed
}
