import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiEasyCmdSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { easyCmdCataloguePaths, easyCmdLoginPath } from './easycmd-catalogue-reader'
import { isEasyCmdOrderDetail } from './easycmd-order-detail'
import { isConfiguredEasyCmdInvoiceRead } from './easycmd-invoice-reader'
import { easyCmdOrderPaths, easyCmdPendingOrderPage } from './easycmd-order-reader'
import { sameSupplierOrigin, SupplierPortalSession } from './supplier-portal-session'

const readPaths = new Set<string>([
  '/',
  easyCmdCataloguePaths.entry,
  easyCmdCataloguePaths.preparation,
  ...Object.values(easyCmdOrderPaths)
])

export function createEasyCmdSupplierSession(
  profileId: string,
  id: PegolottiLiveSupplierId,
  { origin, name, documents }: PegolottiEasyCmdSupplierManifest
): SupplierPortalSession {
  return new SupplierPortalSession(profileId, {
    origin,
    name,
    partition: id,
    loginUrl: new URL('/', origin).href,
    formReadPaths: new Set([
      easyCmdCataloguePaths.families,
      easyCmdCataloguePaths.subfamilies,
      easyCmdCataloguePaths.articles
    ]),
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
              easyCmdPendingOrderPage(target) ||
              isEasyCmdOrderDetail(target) ||
              (documents?.invoices &&
                isConfiguredEasyCmdInvoiceRead(target, origin, documents.invoices))))
          ? url
          : null
      }
      if (easyCmdPendingOrderPage(url) || isEasyCmdOrderDetail(url)) {
        return url
      }
      if (documents?.invoices && isConfiguredEasyCmdInvoiceRead(url, origin, documents.invoices)) {
        return url
      }
      return !url.search && readPaths.has(url.pathname) ? url : null
    }
  })
}
