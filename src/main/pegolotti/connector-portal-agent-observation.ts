import type { SupplierPortalRenderedRequest } from '../../shared/supplier-portal-rendered-observation'
import {
  portals,
  portalKey,
  current,
  release,
  prepareConnectorPortal,
  hasVerifiedSession,
  type ConnectorPortalEntry
} from './connector-portal-registry'
import {
  certifyObservedSupplierDestination,
  supplierCommercialCandidate,
  type SupplierCommercialCandidate
} from './supplier-login-commercial-destination'
import {
  discoverPublicSupplierPortal,
  probePublicSupplierDestination
} from './connector-public-portal-discovery'
import { sameSupplierOrigin } from './supplier-portal-session'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { ConnectorPortalAgentActionError } from './connector-portal-observation'
import { observeConnectorDeliveryTerms } from './connector-delivery-terms-evidence'
import { attachConnectorLinkedOrigin } from './connector-portal-linked-origin'
import { rememberConnectorIdentityOrigins } from './connector-portal-identity-origins'
import {
  connectorIdentityEndpointOrigin,
  connectorLinkedOrigin,
  connectorLinkedShopOrigin,
  connectorPathKey,
  connectorScopedUrl
} from './connector-portal-origin-scope'

const renderedRefusals: Readonly<Record<string, string>> = {
  supplier_observation_reference_unavailable:
    'Cette référence de page rendue n’existe plus : rouvre la page avec pageRendue={action:"ouvrir",chemin:"…"} puis utilise une référence de ce nouveau résultat.',
  supplier_observation_address_refused:
    'Cette adresse ne figure pas dans les liens de lecture observés. Ouvre d’abord la page qui la mentionne ; pour une boutique du même domaine, rattache-la avec sitePublic={siteRef:"…",rattacher:true}.',
  supplier_observation_search_invalid:
    'Ce texte de recherche est refusé : utilise un texte simple de 160 caractères au plus.',
  supplier_observation_busy:
    'Une autre page rendue est en cours de lecture : attends son résultat.',
  supplier_observation_document_changed:
    'La page rendue a changé d’adresse pendant sa lecture : relis le lien observé de destination.'
}

export async function attachConnectorLinkedPortal(
  profileId: string,
  taskId: string,
  reference: { siteRef?: string; address?: string },
  signal: AbortSignal,
  isCurrent: () => boolean
) {
  const entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry) || !isCurrent() || signal.aborted) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  const owns = () => current(entry) && isCurrent() && !signal.aborted
  return attachConnectorLinkedOrigin(entry, reference, signal, owns)
}

export async function inspectConnectorPublicPortal(
  profileId: string,
  taskId: string,
  action: { siteRef?: string; select?: boolean; attach?: boolean; observedAddress?: string },
  signal: AbortSignal,
  isCurrent: () => boolean
) {
  let entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry) || !isCurrent() || signal.aborted) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  if (action.attach) {
    const attached = await attachConnectorLinkedPortal(
      profileId,
      taskId,
      { siteRef: action.siteRef },
      signal,
      isCurrent
    )
    if (!attached) {
      throw new ConnectorPortalAgentActionError('Rattache une boutique liée observée avec siteRef.')
    }
    return attached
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
  const next = probed && certifiedNextStep(active, probed)
  return next ? { ...active.commercial, next } : active.commercial
}

/** After sign-in, a certified probe is attachable only once an admitted page linked the same address. */
function certifiedNextStep(entry: ConnectorPortalEntry, probed: SupplierCommercialCandidate) {
  if (!hasVerifiedSession(entry)) {
    return { sitePublic: { siteRef: probed.siteRef, selectionner: true } }
  }
  const url = URL.parse(probed.url)
  const linked =
    url &&
    connectorLinkedShopOrigin(url, entry.origin) &&
    [...entry.linked.siblings.values()].some((site) => site.url === url.href)
  return linked ? { sitePublic: { siteRef: probed.siteRef, rattacher: true } } : undefined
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
    await attachConnectorLinkedOrigin(entry, { address: request.url }, signal, owns)
  }
  const origins = hasVerifiedSession(entry) ? entry.linked.all() : [entry.origin]
  if (request.kind === 'open') {
    const url = connectorScopedUrl(request.url, origins)
    const primary = url?.origin === entry.origin
    const path = url ? url.pathname + url.search : ''
    const prestaBrowse = primary && entry.prestaBrowsePaths.has(path)
    if (
      !url ||
      (url.search && !prestaBrowse) ||
      url.hash ||
      !entry.paths.has(primary ? path : connectorPathKey(entry.origin, url)) ||
      (!isConnectorReadPath(url.pathname) && !prestaBrowse) ||
      entry.blockedPaths.has(connectorPathKey(entry.origin, url).toLowerCase())
    ) {
      throw new ConnectorPortalAgentActionError(
        'Cette page ne figure pas dans les liens de lecture observés.'
      )
    }
  }
  const observed = await entry.session
    .observeRenderedPage(
      request,
      { profileId, scope, signal, isCurrent: owns },
      (url) => url.origin === entry.origin && entry.prestaBrowsePaths.has(url.pathname + url.search)
    )
    .catch((error: unknown) => {
      const refusal = error instanceof Error ? renderedRefusals[error.message] : undefined
      // A failed linked page may have bounced to its identity provider: relay again next time.
      const linked = request.kind === 'open' && connectorLinkedOrigin(request.url, entry.origin)
      if (!refusal && linked) {
        entry.linked.authenticated.delete(linked)
      }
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
  // Checkout stays on the primary origin: a linked page never proves it.
  if (source && observed.checkoutPath) {
    entry.discovery?.recordCapabilityEvidence({
      capability: 'checkout',
      state: 'verified',
      source: observed.checkoutPath
    })
  }
  const page = connectorScopedUrl(observed.url, origins)
  for (const link of observed.links) {
    const url = connectorScopedUrl(link.url, origins)
    if (url && !url.search && !url.hash && isConnectorReadPath(url.pathname)) {
      entry.paths.add(connectorPathKey(entry.origin, url))
    }
    // Links built by the page's own scripts name sibling shops only on an authenticated page.
    if (!hasVerifiedSession(entry)) {
      continue
    }
    const sibling = URL.parse(link.url)
    const target =
      sibling?.protocol === 'https:' ? new URL(sibling.origin + sibling.pathname) : null
    const identity = sibling && connectorIdentityEndpointOrigin(sibling, entry.origin)
    if (identity) {
      rememberConnectorIdentityOrigins(entry, [identity])
    }
    if (page && target) {
      const source = new URL(page.origin + page.pathname)
      entry.linked.observe(supplierCommercialCandidate(source, target, 'link', link.label))
    }
  }
  return observed
}
