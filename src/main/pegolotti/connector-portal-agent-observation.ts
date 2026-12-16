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
import { ConnectorPortalAgentActionError } from './connector-portal-observation'
import { ConnectorPortalReadRefusal } from './connector-portal-observation-errors'
import { connectorReferencedAddresses } from './connector-portal-data-read'
import { observeConnectorDeliveryTerms } from './connector-delivery-terms-evidence'
import { connectorPathKey, connectorSiteUrl } from './connector-portal-origin-scope'

const renderedRefusals: Readonly<Record<string, string>> = {
  supplier_observation_reference_unavailable:
    'Cette référence de page rendue n’existe plus : rouvre la page avec pageRendue={action:"ouvrir",chemin:"…"} puis utilise une référence de ce nouveau résultat.',
  supplier_observation_address_refused:
    'Adresse refusée : elle est hors du site du fournisseur, ou c’est une adresse de connexion à paramètres, de déconnexion, d’écriture ou de validation de commande.',
  supplier_observation_scope_changed:
    'Cette lecture appartient à une autre demande : relance pageRendue depuis la tâche courante.',
  supplier_observation_search_invalid:
    'Ce texte de recherche est refusé : utilise un texte simple de 160 caractères au plus.',
  supplier_observation_busy:
    'Une autre page rendue est en cours de lecture : attends son résultat.',
  supplier_observation_sign_in_busy:
    'ADE n’a pas pu suivre la redirection de cette page : la fenêtre de connexion du propriétaire est ouverte, ou une autre page du portail est en cours de lecture. Ce n’est pas une demande d’identifiants ; relis la page une fois la fenêtre fermée.',
  supplier_observation_sign_in_failed:
    'La page redirige hors des pages de lecture et ADE n’a pas pu suivre cette redirection (délai dépassé, erreur réseau ou adresse refusée). Ce n’est pas une demande d’identifiants : rouvre la page avec pageRendue, ou lis ses données par leur adresse avec chemin.'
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
      'Cette destination ne figure pas parmi les destinations publiques trouvées pour cette tâche.'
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
    if (!url) {
      throw new ConnectorPortalReadRefusal(
        'off-site',
        'pageRendue ouvre les pages du site du fournisseur : cette adresse est hors de son domaine. Lis une adresse référencée par ses pages avec chemin.'
      )
    }
    if (!entry.readable(url.origin + url.pathname + url.search)) {
      throw new ConnectorPortalReadRefusal(
        'side-effect-address',
        'Cette adresse ressemble à une écriture, une déconnexion ou une validation de commande : ADE ne l’ouvre pas.',
        { method: 'GET', host: url.host, path: url.pathname }
      )
    }
  }
  const observed = await entry.session
    .observeRenderedPage(request, {
      profileId,
      scope,
      signal,
      isCurrent: owns,
      onSignInPage: (page) => {
        entry.signInPage = page
      },
      onRequestHost: entry.hosts.called
    })
    .catch((error: unknown) => {
      const code = error instanceof Error ? error.message : ''
      const refusal = renderedRefusals[code]
      throw refusal ? new ConnectorPortalReadRefusal(code.replaceAll('_', '-'), refusal) : error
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
  // Hosts the signed-in page links or names in its replies become readable by address.
  for (const { url } of observed.externalLinks ?? []) {
    entry.reference(url)
  }
  for (const script of observed.scripts ?? []) {
    entry.hosts.called(script)
  }
  for (const response of observed.responses) {
    if (response.body?.kind === 'json' && entry.hosts.names(response.url)) {
      connectorReferencedAddresses(response.body.value).forEach(entry.reference)
    }
  }
  for (const address of [observed.url, ...observed.links.map((link) => link.url)]) {
    const url = connectorSiteUrl(address, entry.origin)
    if (url) {
      entry.paths.add(connectorPathKey(entry.origin, url))
    }
  }
  return observed
}
