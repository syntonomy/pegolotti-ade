import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  connectorRouteAddress,
  connectorRouteOrigin
} from '../../shared/pegolotti-connector-linked-site'
import { connectorManifestReadOrigin } from './connector-program-read-route'
import { SupplierLoginRequired } from './supplier-adapter'
import { isSupplierPortalSessionBounce } from './supplier-portal-http-request'

/** Lets the site's own sign-in redirect run once, hidden, when another origin of the site bounces. */
export function createDeclarativeLinkedOriginAccess(input: {
  manifest: PegolottiDeclarativeSupplierManifest
  signal: AbortSignal
  usesNativeSession: () => boolean
  restoreNativeSession: () => Promise<void>
  persistNativeSession: () => Promise<void>
  followSignIn: (url: string) => Promise<{ challenge: boolean } | 'busy' | 'failed'>
  // An authenticated read without that redirect, used to check an origin's session before a write.
  probe: (address: string) => Promise<unknown>
}) {
  const { manifest } = input
  const linked = manifest.linkedOrigins ?? []
  const authenticated = new Set<string>()
  const running = new Map<string, Promise<void>>()
  // Hidden windows on one partition run one at a time.
  let queue: Promise<unknown> = Promise.resolve()
  const reconnect = (origin: string) =>
    new SupplierLoginRequired(
      `Reconnecte le compte ${manifest.name} : ${new URL(origin).hostname} demande une nouvelle connexion.`
    )
  const relay = async (origin: string, address?: string) => {
    // The saved cookies must be in the partition first, or the redirect cannot reuse nor persist them.
    await input.restoreNativeSession()
    const root = new URL('/', origin).href
    // Another hidden page of this portal may hold the window: it is tried once more.
    const follow = async (url: string) => {
      const followed = await input.followSignIn(url)
      if (followed !== 'busy') {
        return followed
      }
      await delay(2_000, undefined, { signal: input.signal })
      return input.followSignIn(url)
    }
    let followed = await follow(address ?? root)
    // An address the hidden window refuses or cannot load still lets the origin's root sign in.
    if (followed === 'failed' && address && address !== root) {
      followed = await follow(root)
    }
    input.signal.throwIfAborted()
    if (followed === 'busy') {
      throw new Error(
        `Le portail ${manifest.name} est occupé par une autre lecture ou par sa fenêtre de connexion. Réessaie dans un instant.`
      )
    }
    if (followed === 'failed' || followed.challenge) {
      throw reconnect(origin)
    }
    authenticated.add(origin)
    await input.persistNativeSession().catch(() => undefined)
  }
  const linkedOrigin = (origin: string | undefined) =>
    origin && origin !== manifest.origin && linked.includes(origin) && input.usesNativeSession()
      ? origin
      : null
  const ensure = (origin: string, address?: string): Promise<void> => {
    if (authenticated.has(origin)) {
      return Promise.resolve()
    }
    const existing = running.get(origin)
    if (existing) {
      return existing
    }
    const pending = queue
      .catch(() => undefined)
      .then(() => (authenticated.has(origin) ? undefined : relay(origin, address)))
      .finally(() => running.delete(origin))
    queue = pending
    running.set(origin, pending)
    return pending
  }
  // Saved cookies are tried first: the redirect runs only once a request bounces to sign-in.
  const recover = async <T>(
    origin: string,
    attempt: () => Promise<T>,
    address?: string
  ): Promise<T> => {
    try {
      return await attempt()
    } catch (error) {
      if (!isSupplierPortalSessionBounce(error)) {
        throw error
      }
    }
    authenticated.delete(origin)
    await ensure(origin, address)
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
    /** Runs a read; an origin that bounced to sign-in follows the site's redirect, then is read once more. */
    async read<T>(value: string, read: () => Promise<T>): Promise<T> {
      const url = connectorManifestReadOrigin(manifest, value)
      const origin = linkedOrigin(url?.origin)
      return origin ? recover(origin, read, url?.href) : read()
    },
    /** A rendered page cannot report a sign-in bounce, so its address is first read over HTTP once per session. */
    async render<T>(value: string, render: () => Promise<T>): Promise<T> {
      const origin = linkedOrigin(connectorManifestReadOrigin(manifest, value)?.origin)
      if (origin && !authenticated.has(origin)) {
        await recover(origin, () => input.probe(value), new URL(value, origin).href)
        authenticated.add(origin)
      }
      return render()
    },
    /** A write is never repeated: its origin's cart is read first, and a bounce asks for sign-in. */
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
