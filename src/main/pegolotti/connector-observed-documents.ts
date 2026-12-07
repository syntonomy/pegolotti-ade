import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'

export type ConnectorDocumentRequirements = {
  prestashop: { accountPath: string; historyPath: string }[]
  invoices: boolean
  invoiceUnavailableReason?: 'disabled-by-supplier'
}

export function connectorObservedDocumentIssues(
  manifest: PegolottiConnectorManifest,
  observed: ConnectorDocumentRequirements | undefined
): ConnectorManifestIssue[] {
  if (!observed) {
    return []
  }
  const issues: ConnectorManifestIssue[] = []
  if (
    manifest.version !== 1 ||
    !manifest.prestashopDocuments ||
    manifest.orderSource !== 'portal' ||
    !observed.prestashop.some(
      ({ accountPath, historyPath }) =>
        accountPath === manifest.routes.account && historyPath === manifest.routes.orders
    )
  ) {
    issues.push({
      path: ['prestashopDocuments'],
      code: 'observed-capability-omitted',
      message:
        'L’historique PrestaShop a été vérifié : conserve prestashopDocuments, orderSource portal et les chemins compte et commandes observés.'
    })
  }
  if (observed.invoices && (manifest.version !== 1 || manifest.invoiceImport?.mode !== 'portal')) {
    issues.push({
      path: ['invoiceImport'],
      code: 'observed-capability-omitted',
      message:
        'Un PDF de facture a été vérifié sur ce compte : conserve l’import automatique portal.'
    })
  }
  return issues
}
