import {
  connectorRouteAddress,
  connectorRouteOrigin
} from '../../shared/pegolotti-connector-linked-site'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'
import {
  SupplierLoginRequired,
  type SupplierCollectionContext,
  type SupplierDocumentOperation
} from './supplier-adapter'
import type { DeclarativeSupplierTransport } from './declarative-supplier-adapter'
import { declarativeOrders, declarativeSupplierProductUrl } from './declarative-supplier-payloads'
import { readConnectorResponse } from './declarative-supplier-response'
import { readDeclarativeSupplierInvoices } from './declarative-supplier-invoice-downloads'
import { collectPrestaShopDocuments } from './prestashop-supplier-documents'

export async function collectDeclarativeSupplierDocuments(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  transport: DeclarativeSupplierTransport,
  _revision: number,
  context: SupplierCollectionContext,
  requireAccount: (accountKey: string) => Promise<void>
) {
  const { orderSource } = manifest
  const invoiceImport = manifest.invoiceImport?.mode ?? 'portal'
  const { accountKey, documentOperation, reportReadFailure } = context
  if (!accountKey) {
    throw new SupplierLoginRequired('Connecte ce fournisseur avant le premier relevé.')
  }
  const reportFailure =
    (operation: SupplierDocumentOperation) =>
    (error: unknown): never => {
      reportReadFailure?.(operation, error)
      throw error
    }
  await requireAccount(accountKey)
  if (manifest.prestashopDocuments) {
    const documents = await collectPrestaShopDocuments(
      id,
      manifest,
      (path, accept) => transport.read(path, accept),
      accountKey,
      _revision,
      context
    ).catch(reportFailure(documentOperation ?? 'orders'))
    await requireAccount(accountKey)
    return documents
  }
  const purchases =
    orderSource === 'portal' && documentOperation !== 'invoice-list'
      ? await readConnectorResponse(
          transport,
          manifest,
          'orders',
          connectorRouteAddress(
            manifest,
            'orders',
            requireDeclarativeSupplierRoute(manifest, 'orders')
          ),
          declarativeOrders
        ).catch(reportFailure('orders'))
      : undefined
  const documents =
    invoiceImport === 'portal' && documentOperation !== 'orders'
      ? await readDeclarativeSupplierInvoices(id, manifest, transport, context).catch(
          reportFailure('invoice-list')
        )
      : undefined
  await requireAccount(accountKey)
  return {
    invoices: documents?.invoices ?? [],
    orders: purchases?.orders.map((order) => ({
      ...order,
      currency: 'EUR' as const,
      source: 'portal' as const,
      sourceUrl:
        declarativeSupplierProductUrl(connectorRouteOrigin(manifest, 'orders'), order.sourceUrl, [
          manifest.origin,
          ...(manifest.linkedOrigins ?? [])
        ]) ?? undefined
    })),
    notice: documents?.incomplete ? 'Certaines factures restent à télécharger.' : undefined
  }
}
