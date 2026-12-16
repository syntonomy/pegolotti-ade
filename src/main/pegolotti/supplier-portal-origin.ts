import { createHash } from 'node:crypto'
import { getDomain } from 'tldts'

export function supplierPortalPartition(profileId: string, partition: string): string {
  const profileKey = createHash('sha256').update(profileId).digest('hex')
  return `persist:pegolotti-${partition}-${profileKey}`
}

export function sameSupplierOrigin(value: string, origin: string): URL | null {
  const url = URL.parse(value, origin)
  return url?.protocol === 'https:' && url.origin === origin && !url.username && !url.password
    ? url
    : null
}

/** Any https origin of the supplier's registrable domain, on the default port. */
export function sameSupplierSite(value: string, origin: string): URL | null {
  const url = URL.parse(value, origin)
  const site = supplierSite(origin)
  return url?.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    site !== null &&
    supplierSite(url.origin) === site
    ? url
    : null
}

export function mayNavigateSupplierPortal(policy: { origin: string }, url: string): boolean {
  return (
    sameSupplierOrigin(url, policy.origin) !== null || sameSupplierSite(url, policy.origin) !== null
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
