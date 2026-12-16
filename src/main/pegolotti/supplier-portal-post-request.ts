import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import {
  supplierPortalForm,
  supplierPortalJson,
  type SupplierPortalPost
} from './supplier-portal-http-request'
import { sameSupplierOrigin } from './supplier-portal-origin'

type PostRequest = [url: URL | null, post: SupplierPortalPost]

export function supplierPortalFormRead(
  policy: SupplierPortalPolicy,
  path: string,
  form: URLSearchParams
): PostRequest {
  const url = sameSupplierOrigin(path, policy.origin)
  const allowed = url && !url.search && !url.hash && policy.formReadPaths?.has(url.pathname)
  return [allowed ? url : null, supplierPortalForm(form, false)]
}

/** Cart writes stay on the cart's origin, whatever other origins of the site are read. */
export function supplierPortalCartPost(
  policy: SupplierPortalPolicy,
  path: string,
  form: URLSearchParams
): PostRequest {
  const candidate = policy.cartUrl?.(path)
  const origin = policy.cartOrigin ?? policy.origin
  const url = candidate && !candidate.hash ? sameSupplierOrigin(candidate.href, origin) : null
  return [url, supplierPortalForm(form, policy.cartFollowGetRedirects ?? true)]
}

export function supplierPortalJsonPost(
  policy: SupplierPortalPolicy,
  path: string,
  body: unknown
): PostRequest {
  const url = sameSupplierOrigin(path, policy.cartOrigin ?? policy.origin)
  const allowed = url && !url.search && !url.hash && policy.jsonPostPaths?.includes(url.pathname)
  return [allowed ? url : null, supplierPortalJson(body)]
}
