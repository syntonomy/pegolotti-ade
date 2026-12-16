import type { WebContents } from 'electron'
import { connectorAuthorizationPath } from './connector-portal-origin-scope'
import { isConnectorSideEffectPath, isConnectorSignInPath } from './connector-portal-route-policy'
import { isConnectorSideEffectGet } from './connector-portal-side-effect-address'
import {
  supplierPortalSignOutPath,
  supplierPortalSignOutQuery
} from './supplier-portal-login-observation'
import type { SupplierPortalResourcePolicy } from './supplier-portal-readonly-page'
import type { SupplierReadOnlyPreviewOptions } from './supplier-portal-preview-requests'
import { SupplierPortalRenderedObserver } from './supplier-portal-rendered-observation'
import type { SupplierSignInFollow } from './supplier-portal-sign-in-follow'

/** The builder's rendered observer: any readable page of the supplier's site, opened as a browser would. */
export function createSupplierPortalRenderedObserver(
  profileId: string,
  lifetime: AbortSignal,
  policyReadUrl: (value: string) => URL | null,
  mayNavigate: (url: string) => boolean,
  openReadOnlyPage: (
    url: string,
    allowResource: SupplierPortalResourcePolicy,
    signal: AbortSignal,
    options: SupplierReadOnlyPreviewOptions,
    beforeOpen: (contents: WebContents) => Promise<() => void>
  ) => Promise<{ contents: WebContents; close: () => void }>,
  followSignIn: (url: string, control?: string) => Promise<SupplierSignInFollow>
): SupplierPortalRenderedObserver {
  // A fragment routes a single-page shop; it never reaches the server and is never reported.
  const readUrl = (value: string) => {
    const url = URL.parse(value)
    return url?.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.href.length <= 8192 &&
      policyReadUrl(url.origin + url.pathname + url.search) &&
      !isConnectorSideEffectGet(url)
      ? url
      : null
  }
  const navigable = (value: string) => {
    const url = URL.parse(value)
    return Boolean(url && mayNavigate(value) && !isConnectorSideEffectGet(url))
  }
  return new SupplierPortalRenderedObserver(
    profileId,
    lifetime,
    (value) => mayNavigate(value) && readUrl(value) !== null,
    (url, signal, beforeOpen, observed) =>
      openReadOnlyPage(
        url,
        () => true,
        signal,
        {
          enableScripts: true,
          matchesDocument: navigable,
          observation: observed
        },
        beforeOpen
      ),
    readUrl,
    followSignIn,
    // A link to the site's own sign-in or authorization page: followed by navigation only.
    (url) =>
      mayNavigate(url.href) &&
      !url.hash &&
      (isConnectorSignInPath(url.pathname) || connectorAuthorizationPath.test(url.pathname)) &&
      !isConnectorSideEffectPath(url.pathname) &&
      !supplierPortalSignOutPath.test(url.pathname) &&
      !url.searchParams.has(supplierPortalSignOutQuery)
  )
}
