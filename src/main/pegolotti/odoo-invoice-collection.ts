import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { parseHtml } from './odoo-html'
import {
  isOdooPdf,
  parseOdooInvoiceDetails,
  parseOdooInvoiceList,
  type OdooDocumentReadProfile
} from './odoo-invoice-reading'
import {
  assertOdooAccount,
  odooTransportPortal,
  readOdooHtml,
  validateOdooResponse,
  type OdooTransport
} from './odoo-portal-read'
import { SupplierLoginRequired, type SupplierInvoice } from './supplier-adapter'
import { SupplierPaginationError, SupplierPortalContractError } from './supplier-failure-log'
import type { SupplierPdfDownload } from './supplier-invoice-downloads'
import { isSupplierPortalPushback } from './supplier-portal-pass'

// A safety bound against looping portals; a healthy history ends long before.
const maximumInvoicePages = 1_000
const requestSpacing = 250
const pdfByteLimit = 15 * 1024 * 1024

export async function collectOdooInvoices(
  transport: OdooTransport,
  supplierId: PegolottiLiveSupplierId,
  key: string,
  known: ReadonlySet<string>,
  download: SupplierPdfDownload,
  deferredFiles: ReadonlySet<string> | undefined,
  profile: OdooDocumentReadProfile | undefined,
  reportFailure: (error: unknown) => void
): Promise<{
  invoices: SupplierInvoice[]
  incomplete: boolean
  deferred?: boolean
}> {
  const invoices = new Map<string, SupplierInvoice>()
  const visited = new Set<string>()
  let incomplete = false
  let reported = false
  function reportOnce(error: SupplierPortalContractError | SupplierPaginationError): void {
    if (!reported) {
      reported = true
      reportFailure(error)
    }
  }
  const portal = odooTransportPortal(transport)
  let path: string | null = portal.routes.invoices
  while (path && !visited.has(path) && visited.size < maximumInvoicePages) {
    visited.add(path)
    let page: string
    try {
      page = await readOdooHtml(transport, path)
    } catch (error) {
      // Keep what this pass already read; the paused pass resumes the rest.
      if (visited.size > 1 && isSupplierPortalPushback(error)) {
        return { invoices: [...invoices.values()], incomplete: true, deferred: true }
      }
      throw error
    }
    assertOdooAccount(parseHtml(page), key, portal)
    const batch = parseOdooInvoiceList(page, portal, profile)
    if (!batch.recognized) {
      const error = new SupplierPortalContractError(
        `La liste de factures ${portal.name} n’a pas été reconnue.`
      )
      if (visited.size === 1) {
        throw error
      }
      reportOnce(error)
      return { invoices: [...invoices.values()], incomplete: true }
    }
    path = batch.nextPath
    if (path && visited.has(path)) {
      reportOnce(new SupplierPaginationError(`La pagination des factures ${portal.name} boucle.`))
      incomplete = true
      path = null
    }
    for (const row of batch.rows) {
      const id = `${supplierId}-${row.nativeId}`
      if (known.has(id) || invoices.has(id)) {
        continue
      }
      if (deferredFiles?.has(id)) {
        incomplete = true
        continue
      }
      try {
        await delay(requestSpacing)
        const detail = await readOdooHtml(transport, row.detailPath)
        assertOdooAccount(parseHtml(detail), key, portal)
        const document = parseOdooInvoiceDetails(detail, row, portal, profile)
        const { pdfPath } = document
        if (!pdfPath) {
          reportOnce(
            new SupplierPortalContractError(
              `Le lien de téléchargement ${portal.name} n’a pas été reconnu.`
            )
          )
          incomplete = true
          continue
        }
        const response = await download(() => transport.read(pdfPath), id)
        if (
          !response ||
          response.status === 429 ||
          response.status === 403 ||
          (response.status === 503 && response.headers.has('retry-after'))
        ) {
          return { invoices: [...invoices.values()], incomplete: true, deferred: true }
        }
        const pdf = new Uint8Array(await validateOdooResponse(response, portal).arrayBuffer())
        if (pdf.length > pdfByteLimit || !isOdooPdf(pdf)) {
          incomplete = true
          continue
        }
        invoices.set(id, {
          id,
          number: row.number,
          issuedOn: document.issuedOn,
          totalCents: document.totalCents,
          currency: 'EUR',
          pdf
        })
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
        if (isSupplierPortalPushback(error)) {
          return { invoices: [...invoices.values()], incomplete: true, deferred: true }
        }
        incomplete = true
      }
    }
    if (path) {
      await delay(requestSpacing)
    }
  }
  return { invoices: [...invoices.values()], incomplete: incomplete || Boolean(path) }
}
