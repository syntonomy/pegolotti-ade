import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  connectorRouteAddress,
  connectorRouteOrigin
} from '../../shared/pegolotti-connector-linked-site'
import { connectorManifestReadOrigin } from './connector-program-read-route'
import { SupplierLoginRequired } from './supplier-adapter'
import { isSupplierPortalSessionBounce } from './supplier-portal-http-request'
import { runSupplierLinkedHandoff } from './supplier-portal-linked-handoff'

/** The signed-in page a linked shop was admitted from; its home for older deliveries. */
export function declarativeLinkedEntryUrl(
  manifest: Pick<PegolottiDeclarativeSupplierManifest, 'linkedEntries'>,
  origin: string
): string {
  return (
    manifest.linkedEntries?.find((entry) => URL.parse(entry)?.origin === origin) ??
    new URL('/', origin).href
  )
}

/** Relays the verified account to a declared linked shop before its requests, as discovery did. */
export function createDeclarativeLinkedOriginAccess(input: {
  profileId: string
  partition: string
  manifest: PegolottiDeclarativeSupplierManifest
  signal: AbortSignal
  usesNativeSession: () => boolean
  restoreNativeSession: () => Promise<void>
  persistNativeSession: () => Promise<void>
  // An unrelayed authenticated read, used to check a shop's session before a write.
  probe: (address: string) => Promise<unknown>
}) {
  const { manifest } = input
  const linked = manifest.linkedOrigins ?? []
  const authenticated = new Set<string>()
  const identityOrigins = new Set(manifest.identityOrigins)
  const running = new Map<string, Promise<void>>()
  // Hidden relays on one partition run one at a time.
  let queue: Promise<unknown> = Promise.resolve()
  const reconnect = (origin: string) =>
    new SupplierLoginRequired(
      `Reconnecte le compte ${manifest.name} : sa boutique liée ${new URL(origin).hostname} demande une nouvelle connexion.`
    )
  const relay = async (origin: string) => {
    // The saved cookies must be in the partition first, or the relay cannot reuse nor persist them.
    await input.restoreNativeSession()
    const { outcome, reached } = await runSupplierLinkedHandoff({
      profileId: input.profileId,
      partition: input.partition,
      name: manifest.name,
      url: declarativeLinkedEntryUrl(manifest, origin),
      origins: [manifest.origin, ...linked],
      identityOrigins: [...identityOrigins],
      visible: false,
      signal: input.signal
    })
    for (const host of reached) {
      if (identityOrigins.size < 8) {
        identityOrigins.add(host)
      }
    }
    input.signal.throwIfAborted()
    if (outcome !== 'authenticated') {
      throw reconnect(origin)
    }
    authenticated.add(origin)
    await input.persistNativeSession().catch(() => undefined)
  }
  const linkedOrigin = (origin: string | undefined) =>
    origin && origin !== manifest.origin && linked.includes(origin) && input.usesNativeSession()
      ? origin
      : null
  const ensure = (origin: string): Promise<void> => {
    if (authenticated.has(origin)) {
      return Promise.resolve()
    }
    const existing = running.get(origin)
    if (existing) {
      return existing
    }
    const pending = queue
      .catch(() => undefined)
      .then(() => (authenticated.has(origin) ? undefined : relay(origin)))
      .finally(() => running.delete(origin))
    queue = pending
    running.set(origin, pending)
    return pending
  }
  // Saved cookies are tried first: the relay runs only once a request bounces to sign-in.
  const recover = async <T>(origin: string, attempt: () => Promise<T>): Promise<T> => {
    try {
      return await attempt()
    } catch (error) {
      if (!isSupplierPortalSessionBounce(error)) {
        throw error
      }
    }
    authenticated.delete(origin)
    await ensure(origin)
    try {
      return await attempt()
    } catch (error) {
      throw isSupplierPortalSessionBounce(error) ? reconnect(origin) : error
    }
  }
  const cartProbe = (origin: string) => {
    const path = manifest.routes.cart
    return path !== undefined && connectorRouteOrigin(manifest, 'cart') === origin
      ? () => input.probe(connectorRouteAddress(manifest, 'cart', path))
      : null
  }
  return {
    /** Runs a read; a linked shop that bounced to sign-in is relayed, then read once more. */
    async read<T>(value: string, read: () => Promise<T>): Promise<T> {
      const origin = linkedOrigin(connectorManifestReadOrigin(manifest, value)?.origin)
      return origin ? recover(origin, read) : read()
    },
    /** A rendered page cannot report a sign-in bounce, so its address is first read over HTTP once per session. */
    async render<T>(value: string, render: () => Promise<T>): Promise<T> {
      const origin = linkedOrigin(connectorManifestReadOrigin(manifest, value)?.origin)
      if (origin && !authenticated.has(origin)) {
        await recover(origin, () => input.probe(value))
        authenticated.add(origin)
      }
      return render()
    },
    /** A write is never repeated: its shop's cart is read first, and a bounce asks for sign-in. */
    async write<T>(origin: string | undefined, write: () => Promise<T>): Promise<T> {
      const target = linkedOrigin(origin)
      if (!target) {
        return write()
      }
      if (!authenticated.has(target)) {
        const probe = cartProbe(target)
        await (probe ? recover(target, probe) : ensure(target))
        authenticated.add(target)
      }
      try {
        return await write()
      } catch (error) {
        if (isSupplierPortalSessionBounce(error)) {
          authenticated.delete(target)
          throw reconnect(target)
        }
        throw error
      }
    }
  }
}
