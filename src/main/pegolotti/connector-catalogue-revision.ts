import { isDeepStrictEqual } from 'node:util'
import type Database from '../sqlite/sync-database'
import { readStoredConnectorManifest } from './connector-activation-record'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'

const documentAndCartRoles = new Set([
  'orders',
  'invoices',
  'cart',
  'cartChange',
  'orderConditions',
  'writes'
])
const catalogueRoles = <T extends object>(roles: T | undefined) =>
  roles &&
  Object.fromEntries(Object.entries(roles).filter(([role]) => !documentAndCartRoles.has(role)))

/** The manifest without the document, order-terms and cart parts the catalogue scan never reads. */
export function connectorCatalogueSource(manifest: ConnectorDeliveryManifest): unknown {
  if (manifest.version === 4) {
    const { documents: _documents, orderDraft: _draft, ...catalogue } = manifest
    return catalogue
  }
  if (manifest.version !== 1) {
    return manifest
  }
  const {
    invoiceImport: _invoiceImport,
    prestashopDocuments: _prestashopDocuments,
    orderRequirements: _requirements,
    deliveryTerms: _deliveryTerms,
    checkout: _checkout,
    cartVariants: _cartVariants,
    cartWrites: _cartWrites,
    prestashopCart: _prestashopCart,
    orderEntry: _orderEntry,
    routes: {
      orders: _orders,
      invoices: _invoices,
      invoicePdf: _invoicePdf,
      cart: _cart,
      cartMutation: _cartMutation,
      ...routes
    },
    queryParameters,
    responses,
    programs,
    htmlJson,
    htmlDom,
    recipe,
    ...catalogue
  } = manifest
  return {
    ...catalogue,
    routes,
    queryParameters: queryParameters && { ...queryParameters, invoiceId: undefined },
    responses: catalogueRoles(responses),
    programs: catalogueRoles(programs),
    htmlJson: catalogueRoles(htmlJson),
    htmlDom: catalogueRoles(htmlDom),
    recipe: catalogueRoles(recipe)
  }
}

/**
 * Archives the replaced delivery and returns the catalogue revision its successor inherits, or
 * null when the successor reads the catalogue differently and must reread it under its own revision.
 */
export function archiveReplacedConnectorDelivery(
  db: Database,
  replacesDispatchId: string,
  manifest: ConnectorDeliveryManifest
): number | null {
  const replaced = db
    .prepare(`SELECT manifest, catalogueRevision,
      (SELECT COUNT(*) FROM pegolottiConnectorDeliveries AS archived
       WHERE archived.origin = active.origin AND archived.status = 'archived') AS revision
      FROM pegolottiConnectorDeliveries AS active WHERE dispatchId = ? AND status = 'activated'`)
    .get(replacesDispatchId)
  db.prepare(`UPDATE pegolottiConnectorDeliveries SET status = 'archived'
    WHERE dispatchId = ? AND status = 'activated'`).run(replacesDispatchId)
  const previous = replaced && readStoredConnectorManifest(replaced.manifest)
  if (
    !previous ||
    !isDeepStrictEqual(connectorCatalogueSource(previous), connectorCatalogueSource(manifest))
  ) {
    return null
  }
  return typeof replaced.catalogueRevision === 'number'
    ? replaced.catalogueRevision
    : Number(replaced.revision)
}
