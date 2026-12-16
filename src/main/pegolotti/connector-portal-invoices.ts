import type { PegolottiEasyCmdInvoiceSource } from '../../shared/pegolotti-connector-manifest'
import { isConnectorDocumentReadPath } from './connector-portal-route-policy'
import type {
  createConnectorObservationSession,
  PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import { readConnectorInvoiceResource } from './connector-portal-document-read'
import { easyCmdInvoiceHtml, invoiceDocumentLinks } from './easycmd-invoice-reader'
import { readSupplierPortalPdf } from './supplier-portal-pdf'
import type { observeConnectorOrderHistory } from './easycmd-order-evidence'
import type { easyCmdOrderPaths } from './easycmd-order-list-pages'

type ObservationSession = ReturnType<typeof createConnectorObservationSession>
type ConnectorOrderState = keyof typeof easyCmdOrderPaths

export type ConnectorInvoiceEvidence = {
  status: 'verified' | 'not-observed' | 'incomplete'
  source?: PegolottiEasyCmdInvoiceSource
  listings: string[]
  detailLinks: number
  orderLists: Partial<Record<ConnectorOrderState, 'latest' | 'sampled' | 'all-linked'>>
  failedOrderProbes: ConnectorOrderState[]
  failedInvoiceProbes: number
  /** Invoice links that answered with something other than a PDF, unlike unread listings or links. */
  pdfLessInvoiceLinks: number
}

export function createConnectorInvoiceDiscovery({
  session,
  origin,
  verified,
  observedInvoiceListings,
  readOrderEvidence,
  diagnoseDocuments
}: {
  session: ObservationSession
  origin: string
  verified: PegolottiConnectorPortalEvidence
  observedInvoiceListings: ReadonlySet<string>
  readOrderEvidence: (
    state: ConnectorOrderState,
    isCurrent: () => boolean,
    refresh?: boolean
  ) => ReturnType<typeof observeConnectorOrderHistory>
  diagnoseDocuments?: true
}) {
  let verifiedInvoiceEvidence: ConnectorInvoiceEvidence | undefined
  function assertCurrent(isCurrent: () => boolean) {
    if (!isCurrent()) {
      throw new Error('La session du portail a changé.')
    }
  }
  return async (valid: () => boolean, refresh = false): Promise<ConnectorInvoiceEvidence> => {
    assertCurrent(valid)
    if (verifiedInvoiceEvidence) {
      return verifiedInvoiceEvidence
    }
    const orders = await Promise.all(
      (['pending', 'validated'] as const).map(async (state) => ({
        state,
        evidence: await readOrderEvidence(state, valid, refresh).catch(() => null)
      }))
    )
    assertCurrent(valid)
    const homeListings = verified.links.filter(({ label }) =>
      /\b(factures?|invoices?|avoirs?)\b/i.test(label)
    )
    const listings = [
      ...new Set([
        ...homeListings.map(({ path }) => path),
        ...observedInvoiceListings,
        ...orders.flatMap(({ evidence }) => evidence?.invoiceListings ?? [])
      ])
    ]
      .filter((path) => !diagnoseDocuments || isConnectorDocumentReadPath(path))
      .slice(0, 8)
    const detailLinks = orders.reduce(
      (total, { evidence }) => total + (evidence?.invoiceDocumentLinksObserved ?? 0),
      0
    )
    const orderLists: ConnectorInvoiceEvidence['orderLists'] = {}
    const failedOrderProbes: ConnectorOrderState[] = []
    for (const { state, evidence } of orders) {
      if (evidence) {
        orderLists[state] = evidence.coverage
      }
      if (
        !evidence ||
        evidence.details?.tables === null ||
        evidence.documentDiagnosis?.unreadable
      ) {
        failedOrderProbes.push(state)
      }
    }
    const evidence = { listings, detailLinks, orderLists, failedOrderProbes }
    let failedInvoiceProbes = 0
    let pdfLessInvoiceLinks = 0
    for (const listPath of listings) {
      const listUrl = new URL(listPath, origin)
      const list = await readConnectorInvoiceResource(session, listUrl, valid)
        .then((response) => easyCmdInvoiceHtml(response, listUrl))
        .catch(() => null)
      assertCurrent(valid)
      if (!list) {
        failedInvoiceProbes += 1
        continue
      }
      for (const candidate of invoiceDocumentLinks(list, listUrl).slice(0, 3)) {
        const response = await readConnectorInvoiceResource(
          session,
          candidate.url,
          valid,
          'application/pdf'
        ).catch(() => null)
        const pdf =
          response && (await readSupplierPortalPdf(response, candidate.url).catch(() => null))
        assertCurrent(valid)
        if (!pdf) {
          failedInvoiceProbes += 1
          pdfLessInvoiceLinks += response ? 1 : 0
          continue
        }
        verifiedInvoiceEvidence = {
          ...evidence,
          status: 'verified',
          failedInvoiceProbes,
          pdfLessInvoiceLinks,
          source: {
            listPath,
            pdfPath: candidate.url.pathname,
            idParameter: candidate.parameter
          }
        }
        return verifiedInvoiceEvidence
      }
    }
    return {
      ...evidence,
      status:
        failedOrderProbes.length || listings.length || detailLinks ? 'incomplete' : 'not-observed',
      failedInvoiceProbes,
      pdfLessInvoiceLinks
    }
  }
}
