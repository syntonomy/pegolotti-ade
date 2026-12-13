export type ConnectorProgramRead = {
  url: string
  status: number
  contentType: string | null
  body: string
}

const maximumBytes = 48 * 1024 * 1024
const idleLifetimeMs = 10 * 60_000

/** Portal pages a catalogue import already read, so a product listed in several categories is fetched once. */
export type ConnectorProgramReadCache = {
  readonly accountKey: string
  usedAt: number
  bytes: number
  readonly replies: Map<string, ConnectorProgramRead>
}

export function connectorProgramReadCache(
  current: ConnectorProgramReadCache | undefined,
  accountKey: string,
  restart: boolean,
  now = Date.now()
): ConnectorProgramReadCache {
  if (!restart && current?.accountKey === accountKey && now - current.usedAt < idleLifetimeMs) {
    current.usedAt = now
    return current
  }
  return { accountKey, usedAt: now, bytes: 0, replies: new Map() }
}

export function rememberConnectorProgramRead(
  cache: ConnectorProgramReadCache,
  href: string,
  read: ConnectorProgramRead
): void {
  const size = Buffer.byteLength(read.body)
  if (size > maximumBytes / 8 || cache.replies.has(href)) {
    return
  }
  cache.replies.set(href, read)
  cache.bytes += size
  for (const [key, entry] of cache.replies) {
    if (cache.bytes <= maximumBytes) {
      break
    }
    cache.replies.delete(key)
    cache.bytes -= Buffer.byteLength(entry.body)
  }
}

/** Keeps an import's reads between its pages and releases them once it ends or sits idle. */
export function connectorProgramReadHolder() {
  let held: ConnectorProgramReadCache | undefined
  let release: ReturnType<typeof setTimeout> | undefined
  return {
    take(accountKey: string, restart: boolean): ConnectorProgramReadCache {
      clearTimeout(release)
      held = connectorProgramReadCache(held, accountKey, restart)
      return held
    },
    settle(cache: ConnectorProgramReadCache, more: boolean): void {
      if (held !== cache) {
        return
      }
      clearTimeout(release)
      const drop = () => {
        held = held === cache ? undefined : held
      }
      if (!more) {
        drop()
        return
      }
      // One-shot: a paused or abandoned import does not keep logged-in pages in memory.
      release = setTimeout(drop, idleLifetimeMs)
      release.unref?.()
    }
  }
}
