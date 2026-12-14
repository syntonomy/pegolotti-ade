import { createHash } from 'node:crypto'
import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'
import type { PegolottiSupplierConnector } from '../../shared/pegolotti-supplier-connector'
import {
  describeSupplierConnector,
  type SupplierAdapter,
  type SupplierIdentity
} from './supplier-adapter'

export const invoiceParserVersion = 8

export function invoiceParserProfile(supplier?: SupplierIdentity): string | null {
  const layout = supplier?.connector?.invoiceLayout ?? null
  // headers keeps the stored profiles of earlier versions current.
  return layout ? JSON.stringify({ layout, headers: [] }) : null
}

export function invoiceLayoutDigest(layout: PegolottiInvoiceLayout): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .toSorted(([a], [b]) => a.localeCompare(b))
              .map(([name, entry]) => [name, canonical(entry)])
          )
        : value
  return `layout:${createHash('sha256')
    .update(JSON.stringify(canonical(layout)))
    .digest('hex')}`
}

/** The adapter's connector contract, with the digest of the layout its invoices are read by. */
export function describeLayoutConnector(
  adapter: SupplierAdapter,
  layout?: PegolottiInvoiceLayout
): PegolottiSupplierConnector {
  const connector = describeSupplierConnector(adapter)
  return layout ? { ...connector, invoiceLayout: invoiceLayoutDigest(layout) } : connector
}
