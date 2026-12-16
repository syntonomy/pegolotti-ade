import { connectorObservedPath, isConnectorDocumentReadPath } from './connector-portal-route-policy'
import {
  observeConnectorPortalPage,
  type createConnectorObservationSession,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import { withObservedDocumentRead } from './connector-portal-document-read'
import { verifyObservedPrestaShopDocuments } from './prestashop-portal-proof'
import { SupplierPortalContextError } from './supplier-failure-log'
import type { ConnectorDocumentRequirements } from './connector-observed-documents'

export function createConnectorPrestaShopDocumentDiscovery(
  session: ReturnType<typeof createConnectorObservationSession>,
  origin: string,
  verified: PegolottiConnectorPortalEvidence,
  isConnected: () => boolean,
  diagnoseDocuments: boolean
) {
  const paths = new Map<string, { accountPath: string; historyPath: string }>()
  let invoices = false
  let invoiceUnavailableReason: 'disabled-by-supplier' | undefined
  let invoiceChannel: ConnectorDocumentRequirements['invoiceChannel']
  return {
    requirements(): ConnectorDocumentRequirements | undefined {
      return isConnected() && paths.size
        ? {
            prestashop: [...paths.values()].map((path) => ({ ...path })),
            invoices,
            ...(invoiceUnavailableReason && { invoiceUnavailableReason }),
            ...(invoiceChannel && { invoiceChannel })
          }
        : undefined
    },
    async verify(accountPath: string, historyPath: string, isCurrent: () => boolean) {
      const valid = () => isConnected() && isCurrent()
      const assertCurrent = () => {
        if (!valid()) {
          throw new Error('La session du portail a changé.')
        }
      }
      const documentPaths = [accountPath, historyPath]
      const isBlocked = (path: string) => session.blockedPaths.has(path.toLowerCase())
      const unobservedDocuments = () =>
        new SupplierPortalContextError(
          'Le compte et l’historique doivent figurer parmi les liens de lecture observés.'
        )
      if (
        diagnoseDocuments ||
        !valid() ||
        accountPath === historyPath ||
        documentPaths.some(
          (path) =>
            connectorObservedPath(path, origin) !== path ||
            !isConnectorDocumentReadPath(path) ||
            isBlocked(path)
        )
      ) {
        throw unobservedDocuments()
      }
      const homeLinksTo = (path: string) => verified.links.some((link) => link.path === path)
      for (const path of documentPaths.filter(homeLinksTo)) {
        session.paths.add(path)
      }
      if (!session.paths.has(historyPath) && homeLinksTo(accountPath)) {
        const account = await observeConnectorPortalPage(session, origin, accountPath, valid)
        assertCurrent()
        if (
          'evidence' in account &&
          account.evidence.path === accountPath &&
          account.evidence.prestashop?.accountMarker &&
          account.evidence.links.some(({ path }) => path === historyPath)
        ) {
          session.paths.add(historyPath)
        }
      }
      if (documentPaths.some((path) => !session.paths.has(path) || isBlocked(path))) {
        throw unobservedDocuments()
      }
      const result = await verifyObservedPrestaShopDocuments(
        (path, accept) => {
          assertCurrent()
          const target = new URL(path, origin)
          return withObservedDocumentRead(session, target, () =>
            session.session.read(target.href, accept)
          )
        },
        new URL(accountPath, origin),
        new URL(historyPath, origin),
        valid
      )
      assertCurrent()
      paths.set(JSON.stringify([accountPath, historyPath]), { accountPath, historyPath })
      invoices ||= result.invoices === 'verified'
      invoiceUnavailableReason = result.invoiceUnavailableReason
      invoiceChannel =
        result.invoiceUnavailableReason ??
        (result.invoices === 'verified' || result.incomplete
          ? undefined
          : result.invoiceCandidates
            ? 'links-without-pdf'
            : 'no-section-found')
      return { ...result, ...(invoiceChannel && { invoiceChannel }) }
    }
  }
}
