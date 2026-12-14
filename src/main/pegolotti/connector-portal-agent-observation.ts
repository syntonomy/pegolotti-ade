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
  return active.commercial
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
    const url = sameSupplierOrigin(request.url, entry.origin)
    const path = url ? url.pathname + url.search : ''
    const prestaBrowse = entry.prestaBrowsePaths.has(path)
    if (
      !url ||
      (url.search && !prestaBrowse) ||
      url.hash ||
      !entry.paths.has(path) ||
      (!isConnectorReadPath(url.pathname) && !prestaBrowse) ||
      entry.blockedPaths.has(url.pathname.toLowerCase())
    ) {
      throw new ConnectorPortalAgentActionError(
        'Cette page ne figure pas dans les liens de lecture observés.'
      )
    }
  }
  const observed = await entry.session.observeRenderedPage(
    request,
    { profileId, scope, signal, isCurrent: owns },
    (url) => entry.prestaBrowsePaths.has(url.pathname + url.search)
  )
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
  if (observed.checkoutPath) {
    entry.discovery?.recordCapabilityEvidence({
      capability: 'checkout',
      state: 'verified',
      source: observed.checkoutPath
    })
  }
  for (const link of observed.links) {
    const url = sameSupplierOrigin(link.url, entry.origin)
    if (url && !url.search && !url.hash && isConnectorReadPath(url.pathname)) {
      entry.paths.add(url.pathname)
    }
  }
  return observed
}
