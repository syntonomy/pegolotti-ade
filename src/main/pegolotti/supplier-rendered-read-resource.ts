import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'
import { supplierObservationResourceUrl } from './supplier-portal-observation-data'

const assetTypes: Readonly<Record<string, RegExp>> = {
  script: /\.m?js$/i,
  stylesheet: /\.css$/i,
  image: /\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i,
  font: /\.(?:eot|otf|ttf|woff2?)$/i
}
const cacheParameter =
  /^(?:v|ver|version|rev|hash|cache|cachebust|cachebuster|build|mtime|t|_|w|width|h|height|q|quality|format|fit|auto|dpr)$/i

export function allowsSupplierRenderedReadResource(
  policy: Pick<SupplierPortalPolicy, 'origin' | 'resourceOrigins' | 'readUrl'>,
  resource: URL,
  type: string
): boolean {
  const onSite = (value: string | undefined) =>
    value !== undefined && mayNavigateSupplierPortal(policy, value)
  if (type === 'xhr' || type === 'fetch' || type === 'other') {
    return onSite(policy.readUrl(resource.href)?.origin)
  }
  if (
    !assetTypes[type]?.test(resource.pathname) ||
    !(onSite(resource.origin) || policy.resourceOrigins?.includes(resource.origin)) ||
    !supplierObservationResourceUrl(resource.href) ||
    resource.searchParams.size > 8
  ) {
    return false
  }
  const parameters = [...resource.searchParams]
  return (
    new Set(parameters.map(([name]) => name)).size === parameters.length &&
    parameters.every(
      ([name, value]) =>
        cacheParameter.test(name) && value.length <= 240 && !/[\p{Cc}\p{Cf}]/u.test(value)
    )
  )
}
