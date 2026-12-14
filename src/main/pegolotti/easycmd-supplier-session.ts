import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiEasyCmdSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { easyCmdCataloguePaths, easyCmdLoginPath } from './easycmd-catalogue-reader'
import { isEasyCmdOrderDetail } from './easycmd-order-detail'
import { isConfiguredEasyCmdInvoiceRead } from './easycmd-invoice-reader'
import { easyCmdOrderPaths, easyCmdOrderListPage } from './easycmd-order-list-pages'
import { easyCmdCartPaths, isEasyCmdDraftReadUrl } from './easycmd-cart-reader'
import { sameSupplierOrigin, SupplierPortalSession } from './supplier-portal-session'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'

const readPaths = new Set<string>([
  '/',
  easyCmdCataloguePaths.entry,
  easyCmdCataloguePaths.preparation,
  ...Object.values(easyCmdOrderPaths)
])

export function createEasyCmdSupplierSession(
  profileId: string,
  id: PegolottiLiveSupplierId,
  { origin, name, documents, orderDraft }: PegolottiEasyCmdSupplierManifest,
  options?: SupplierPortalSessionOptions
): SupplierPortalSession {
  return new SupplierPortalSession(
    profileId,
    {
      origin,
      name,
      partition: id,
      loginUrl: new URL('/', origin).href,
      ...(orderDraft && {
        jsonPostPaths: [easyCmdCartPaths.add],
        cartUrl(value: string) {
          const url = sameSupplierOrigin(value, origin)
          return url &&
            !url.search &&
            !url.hash &&
            (url.pathname === easyCmdCartPaths.quantity ||
              url.pathname === easyCmdCartPaths.discard)
            ? url
            : null
        }
      }),
      formReadPaths: new Set([
        easyCmdCataloguePaths.families,
        easyCmdCataloguePaths.subfamilies,
        easyCmdCataloguePaths.articles
      ]),
      // Order, invoice and catalogue pages are idempotent; sign-in and draft pages are not retried.
      retryReadUrl: (url) =>
        url.pathname !== easyCmdLoginPath &&
        url.pathname !== easyCmdCataloguePaths.preparation &&
        (easyCmdOrderListPage(url) !== null ||
          isEasyCmdOrderDetail(url) ||
          Boolean(
            documents?.invoices && isConfiguredEasyCmdInvoiceRead(url, origin, documents.invoices)
          ) ||
          (!url.search && url.pathname !== '/' && readPaths.has(url.pathname))),
      readUrl(value) {
        const url = sameSupplierOrigin(value, origin)
        if (!url || url.hash) {
          return null
        }
        if (url.pathname === easyCmdLoginPath) {
          const [parameter] = url.searchParams.keys()
          const returnTo = parameter && url.searchParams.get(parameter)
          const target = returnTo && sameSupplierOrigin(returnTo, origin)
          return !url.search ||
            (url.searchParams.size === 1 &&
              parameter?.toLowerCase() === 'returnurl' &&
              target &&
              !target.hash &&
              ((!target.search && readPaths.has(target.pathname)) ||
                easyCmdOrderListPage(target) ||
                isEasyCmdOrderDetail(target) ||
                (orderDraft && isEasyCmdDraftReadUrl(target)) ||
                (documents?.invoices &&
                  isConfiguredEasyCmdInvoiceRead(target, origin, documents.invoices))))
            ? url
            : null
        }
        if (easyCmdOrderListPage(url) || isEasyCmdOrderDetail(url)) {
          return url
        }
        if (orderDraft && isEasyCmdDraftReadUrl(url)) {
          return url
        }
        if (
          documents?.invoices &&
          isConfiguredEasyCmdInvoiceRead(url, origin, documents.invoices)
        ) {
          return url
        }
        return !url.search && readPaths.has(url.pathname) ? url : null
      }
    },
    options
  )
}
