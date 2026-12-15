import { getDomain } from 'tldts'

export function sameSupplierOrigin(value: string, origin: string): URL | null {
  const url = URL.parse(value, origin)
  return url?.protocol === 'https:' && url.origin === origin && !url.username && !url.password
    ? url
    : null
}

export function mayNavigateSupplierPortal(
  policy: { origin: string; navigationOrigins?: readonly string[] },
  url: string
): boolean {
  return [policy.origin, ...(policy.navigationOrigins ?? [])].some(
    (origin) => sameSupplierOrigin(url, origin) !== null
  )
}

/** Registrable domain of an https address, so sibling hosts such as an identity server count as the same site. */
export function supplierSite(value: string): string | null {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password
    ? getDomain(url.hostname, { allowPrivateDomains: true })
    : null
}

export function includesSupplierSiteHost(hosts: readonly string[] | undefined, origin: string) {
  const site = supplierSite(origin)
  return site !== null && (hosts ?? []).some((host) => supplierSite(`https://${host}/`) === site)
}
