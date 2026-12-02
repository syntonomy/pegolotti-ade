import { randomUUID } from 'node:crypto'
import { session, type Cookie, type CookiesSetDetails, type Session } from 'electron'

export function supplierPreviewCookie(
  cookie: Cookie,
  origins: readonly string[]
): CookiesSetDetails | null {
  const domain = cookie.domain?.replace(/^\./, '')
  const path = cookie.path
  if (
    !domain ||
    !path?.startsWith('/') ||
    !origins.some((value) => {
      const { hostname } = new URL(value)
      return hostname === domain || (!cookie.hostOnly && hostname.endsWith(`.${domain}`))
    })
  ) {
    return null
  }
  return {
    url: `https://${domain}${path}`,
    ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
    name: cookie.name,
    value: cookie.value,
    path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    ...(cookie.session ? {} : { expirationDate: cookie.expirationDate })
  }
}

export async function openTemporarySupplierBrowser(
  source: Session,
  origins: readonly string[]
): Promise<Session> {
  const preview = session.fromPartition(`pegolotti-preview-${randomUUID()}`, { cache: false })
  for (const cookie of await source.cookies.get({})) {
    const candidate = supplierPreviewCookie(cookie, origins)
    if (candidate) {
      await preview.cookies.set(candidate)
    }
  }
  return preview
}
