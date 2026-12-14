import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { SupplierCollectionContext, SupplierInvoice } from './supplier-adapter'
import type { DeclarativeSupplierSession } from './declarative-supplier-session'
import {
  declarativeInvoices,
  declarativeSupplierFingerprint
} from './declarative-supplier-payloads'
import { readConnectorResponse, requireSupplierResponse } from './declarative-supplier-response'
import { isSupplierPdf } from './supplier-invoice-pdf'
import { isSupplierPortalPushback } from './supplier-portal-pass'

export async function readDeclarativeSupplierInvoices(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  transport: Pick<DeclarativeSupplierSession, 'read' | 'readJson'>,
  context: SupplierCollectionContext
): Promise<{ invoices: SupplierInvoice[]; incomplete: boolean }> {
  const { invoices: invoiceList, invoicePdf } = manifest.routes
  if (!invoiceList || !invoicePdf || manifest.invoiceImport?.mode === 'manual') {
    throw new Error('La lecture des factures sur le portail est indisponible.')
  }
  const invoiceIdParameter = manifest.queryParameters?.invoiceId ?? 'id'
  const { invoices } = await readConnectorResponse(
    transport,
    manifest,
    'invoices',
    invoiceList,
    declarativeInvoices
  )
  const imported: SupplierInvoice[] = []
  const seen = new Set<string>()
  let incomplete = false
  for (const { id: sourceId, ...document } of invoices) {
    const invoiceId = declarativeSupplierFingerprint(id, sourceId)
    if (context.knownInvoices.has(invoiceId) || seen.has(invoiceId)) {
      continue
    }
    seen.add(invoiceId)
    if (context.deferredInvoiceFiles?.has(invoiceId)) {
      incomplete = true
      continue
    }
    let pdf: Response | null
    try {
      pdf = await context.downloadInvoice(
        () =>
          transport.read(`${invoicePdf}?${new URLSearchParams([[invoiceIdParameter, sourceId]])}`),
        invoiceId
      )
    } catch (error) {
      // Keep the PDFs this pass already read; the paused pass resumes the rest.
      if (!isSupplierPortalPushback(error)) {
        throw error
      }
      incomplete = true
      break
    }
    if (pdf?.status === 401 || pdf?.status === 403) {
      requireSupplierResponse(pdf)
    }
    if (!pdf?.ok) {
      incomplete = true
      if (!pdf || pdf.status === 429 || pdf.status === 503) {
        break
      }
      continue
    }
    const bytes = new Uint8Array(await pdf.arrayBuffer())
    if (!isSupplierPdf(bytes)) {
      incomplete = true
      continue
    }
    imported.push({ ...document, id: invoiceId, currency: 'EUR', pdf: bytes })
  }
  return { invoices: imported, incomplete }
}
