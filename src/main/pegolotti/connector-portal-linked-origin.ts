import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import {
  ConnectorPortalAgentActionError,
  ConnectorPortalObservationRedirectError,
  observeConnectorPortalPage,
  type createConnectorObservationSession
} from './connector-portal-observation'
import {
  connectorLinkedOrigin,
  connectorLinkedShopOrigin,
  connectorPathKey,
  maxConnectorLinkedOrigins
} from './connector-portal-origin-scope'
import { current, hasVerifiedSession, type ConnectorPortalEntry } from './connector-portal-registry'
import { setTimeout as delay } from 'node:timers/promises'
import {
  rememberConnectorIdentityOrigins,
  restoreConnectorIdentityOrigins
} from './connector-portal-identity-origins'
import { supplierCommercialCandidate } from './supplier-login-commercial-destination'
import { runSupplierLinkedHandoff } from './supplier-portal-linked-handoff'

const refused =
  'Cette boutique n’a pas été observée comme lien du même domaine sur une page authentifiée ou rendue d’une origine déjà admise de cette session. Lis d’abord la page qui la mentionne (linkedSites), puis rattache sa référence ; ne devine jamais un hôte.'

/** Admits a same-site shop linked from an admitted page of this verified session; the primary stays. */
export function admitConnectorLinkedOrigin(
  entry: ConnectorPortalEntry,
  reference: { siteRef?: string; address?: string }
): { origin: string; url: string } {
  if (!hasVerifiedSession(entry)) {
    throw new ConnectorPortalAgentActionError(
      'Une boutique liée se rattache seulement à une session vérifiée. Avant la connexion, choisis la destination avec sitePublic={siteRef:"…",selectionner:true}, puis appelle connexion:true.'
    )
  }
  const { linked } = entry
  const observed = [...linked.siblings.values()]
  const named = reference.siteRef
    ? [...observed, ...(entry.commercial?.candidates ?? [])].find(
        ({ siteRef }) => siteRef === reference.siteRef
      )?.url
    : reference.address
  const wanted = named === undefined ? null : URL.parse(named)
  const origin = wanted && connectorLinkedOrigin(wanted.href, entry.origin)
  if (!wanted || !origin || linked.identityOrigins.has(origin)) {
    throw new ConnectorPortalAgentActionError(refused)
  }
  // A certified public probe is not evidence: only links read on an admitted origin's pages count.
  const admitted = linked.all()
  const admissible = observed.filter((candidate) => {
    const url = URL.parse(candidate.url)
    return (
      url &&
      connectorLinkedShopOrigin(url, entry.origin) === origin &&
      admitted.includes(URL.parse(candidate.sourceUrl)?.origin ?? '')
    )
  })
  const site = admissible.find(({ url }) => url === wanted.href) ?? admissible[0]
  let saved = linked.admitted.get(origin)
  if (!saved) {
    if (!site) {
      throw new ConnectorPortalAgentActionError(refused)
    }
    if (linked.origins.size >= maxConnectorLinkedOrigins) {
      throw new ConnectorPortalAgentActionError(
        `Cette session a déjà ${maxConnectorLinkedOrigins} boutiques liées. Poursuis avec celles déjà rattachées.`
      )
    }
    linked.admit(origin)
    saved = { url: site.url, sourceUrl: site.sourceUrl }
    recordAdmission(entry, { origin, ...saved })
  }
  for (const candidate of admissible) {
    entry.paths.add(connectorPathKey(entry.origin, new URL(candidate.url)))
  }
  // Relays only ever open the address recorded at admission, never a caller-supplied one.
  return { origin, url: saved.url }
}

function recordAdmission(
  entry: ConnectorPortalEntry,
  record: { origin: string; url: string; sourceUrl: string }
) {
  entry.linked.admitted.set(record.origin, { url: record.url, sourceUrl: record.sourceUrl })
  try {
    entry.input.onLinkedOriginAdmitted?.(record)
  } catch {
    console.warn('[pegolotti] La boutique liée n’a pas pu être mémorisée pour la reprise.')
  }
}

/** Restores the identity hosts, then the linked shops the task saved, read again from its record. */
export function restoreConnectorLinkedOrigins(entry: ConnectorPortalEntry): void {
  const saved = entry.input.readLinkedRecords?.() ?? {
    linkedOrigins: entry.input.linkedOrigins ?? [],
    identityOrigins: entry.input.identityOrigins ?? []
  }
  restoreConnectorIdentityOrigins(entry, saved.identityOrigins)
  for (const record of saved.linkedOrigins) {
    const source = URL.parse(record.sourceUrl)
    const url = URL.parse(record.url)
    if (!source || !url || connectorLinkedShopOrigin(url, entry.origin) !== record.origin) {
      continue
    }
    const site = supplierCommercialCandidate(source, url, 'link', url.hostname)
    entry.linked.observe(site)
    try {
      const { origin } = admitConnectorLinkedOrigin(entry, { siteRef: site.siteRef })
      // Saved cookies are tried first: a scoped read that bounces clears this and relays again.
      entry.linked.authenticated.add(origin)
    } catch {
      // A shop no longer admissible stays out; the worker can observe and attach it again.
    }
  }
}

type LinkedHandoff = { visible: boolean; done: Promise<void> }
const handoffs = new WeakMap<ConnectorPortalEntry, Map<string, LinkedHandoff>>()
const ownerWaitMs = 120_000

/** Lets the linked shop's identity provider set its own host session on the shared partition. */
export function authenticateConnectorLinkedOrigin(
  entry: ConnectorPortalEntry,
  origin: string,
  signal: AbortSignal,
  owns: () => boolean,
  visible = false
): Promise<void> {
  const url = entry.linked.admitted.get(origin)?.url
  if (!url) {
    return Promise.reject(new ConnectorPortalAgentActionError(refused))
  }
  if (entry.linked.authenticated.has(origin) && !visible) {
    return Promise.resolve()
  }
  if (!entry.session.usesNativeSession()) {
    return Promise.reject(
      new ConnectorPortalAgentActionError(
        'Ce portail passe par le navigateur externe : une boutique liée ne peut pas y être authentifiée par ADE.'
      )
    )
  }
  const running = handoffs.get(entry) ?? new Map<string, LinkedHandoff>()
  handoffs.set(entry, running)
  const existing = running.get(origin)
  if (existing?.visible && !visible) {
    return Promise.reject(
      new ConnectorPortalAgentActionError(
        'Le propriétaire termine la connexion de cette boutique liée dans la fenêtre ouverte par ADE. Appelle connexion:true pour suivre son état, puis relance la lecture.'
      )
    )
  }
  if (existing && visible && !existing.visible) {
    // The owner's window opens only once the hidden relay for this shop has settled.
    return existing.done.then(
      () => undefined,
      () => authenticateConnectorLinkedOrigin(entry, origin, signal, owns, true)
    )
  }
  if (existing) {
    return existing.done
  }
  const interaction = () => {
    entry.linkedInteraction = origin
    return new ConnectorPortalAgentActionError(
      'La boutique liée demande une action du propriétaire auprès de son service d’identité. Appelle connexion:true : ADE ouvre cette boutique dans la fenêtre de connexion du même compte, puis relance la lecture.'
    )
  }
  if (!visible && entry.linked.ownerStep.has(origin)) {
    return Promise.reject(interaction())
  }
  const done = (async () => {
    const { outcome, reached, proof } = await runSupplierLinkedHandoff({
      profileId: entry.input.profileId,
      partition: pegolottiConnectorIdForOrigin(entry.origin),
      name: entry.input.name,
      url,
      origins: entry.linked.all(),
      identityOrigins: [...entry.linked.identityOrigins],
      visible,
      ownerConfirms: visible && entry.linked.ownerStep.has(origin),
      // The owner's window belongs to the portal session, not to the call that opened it.
      signal: visible ? entry.session.access.lifetime : signal
    })
    rememberConnectorIdentityOrigins(entry, reached, true)
    if (!owns() || !hasVerifiedSession(entry)) {
      throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
    }
    if (outcome === 'authenticated') {
      entry.linked.authenticated.add(origin)
      entry.linked.ownerStep.delete(origin)
      // Even after the owner's window, a page proof sends the next bounce back to the owner.
      if (proof === 'sign-out') {
        entry.linked.unconfirmed.delete(origin)
      } else {
        entry.linked.unconfirmed.add(origin)
      }
      entry.linkedInteraction = undefined
      entry.linkedClosed = undefined
      // Native cookies only: a relay never offers a captured password for storage.
      await entry.session.access.persistNativeSession().catch(() => undefined)
      return
    }
    if (outcome === 'interaction') {
      throw interaction()
    }
    if (outcome === 'closed') {
      entry.linkedClosed = origin
      throw new ConnectorPortalAgentActionError(
        'Le propriétaire a fermé la fenêtre de la boutique liée. Ne rappelle pas connexion:true : seul le propriétaire la rouvre.'
      )
    }
    throw new ConnectorPortalAgentActionError(
      'Le relais de connexion de la boutique liée a été interrompu. Relance la même lecture.'
    )
  })().finally(() => running.delete(origin))
  running.set(origin, { visible, done })
  return done
}

/** Shows a linked shop's identity step to the owner and waits a bounded time, like sign-in. */
export async function openConnectorLinkedInteraction(
  entry: ConnectorPortalEntry,
  origin: string,
  signal: AbortSignal,
  owns: () => boolean
) {
  // The relay outlives this call, so it stays bound to the portal entry only.
  const relay = authenticateConnectorLinkedOrigin(entry, origin, signal, () => current(entry), true)
  const waited = new AbortController()
  const settled = await Promise.race([
    relay.then(
      () => true,
      () => false
    ),
    delay(ownerWaitMs, false, { signal: AbortSignal.any([signal, waited.signal]) }).catch(
      () => false
    )
  ]).finally(() => waited.abort())
  if (!owns()) {
    throw new ConnectorPortalAgentActionError('La demande de connecteur a changé.')
  }
  const authenticated = settled && entry.linked.authenticated.has(origin)
  return {
    state: authenticated ? entry.state : ('awaiting-login' as const),
    origin: entry.origin,
    entryPath: entry.home,
    authenticationRequired: !authenticated,
    linkedOrigin: origin
  }
}

/** Admission then handoff for a same-site reference; addresses on the primary origin pass through. */
export async function attachConnectorLinkedOrigin(
  entry: ConnectorPortalEntry,
  reference: { siteRef?: string; address?: string },
  signal: AbortSignal,
  owns: () => boolean
) {
  if (reference.address !== undefined && !connectorLinkedOrigin(reference.address, entry.origin)) {
    return null
  }
  const linked = admitConnectorLinkedOrigin(entry, reference)
  await authenticateConnectorLinkedOrigin(entry, linked.origin, signal, owns)
  return { attached: true, origin: linked.origin, url: linked.url, primaryOrigin: entry.origin }
}

/** Reads a scoped page; a linked page that bounced to its identity provider needs a new relay. */
export async function observeConnectorScopedPage(
  session: ReturnType<typeof createConnectorObservationSession>,
  target: { origin: string; path: string },
  isCurrent: () => boolean
) {
  const linked = target.origin !== session.origin
  const expire = () => {
    session.linked.expire(target.origin)
    return new ConnectorPortalAgentActionError(
      'La boutique liée demande une nouvelle authentification. Relis cette page avec chemin et son adresse absolue : ADE refait d’abord le relais de connexion ; si ADE le demande, appelle connexion:true.'
    )
  }
  const observed = await observeConnectorPortalPage(
    session,
    target.origin,
    target.path,
    isCurrent
  ).catch((error: unknown) => {
    throw linked && error instanceof ConnectorPortalObservationRedirectError && error.bounce
      ? expire()
      : error
  })
  if (linked && !('evidence' in observed)) {
    throw expire()
  }
  return observed
}
