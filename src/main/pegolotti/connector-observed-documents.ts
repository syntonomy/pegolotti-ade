import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiInvoiceChannel } from '../../shared/pegolotti-connector-document-import'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'

export type ConnectorDocumentRequirements = {
  prestashop: { accountPath: string; historyPath: string }[]
  invoices: boolean
  invoiceUnavailableReason?: 'disabled-by-supplier'
  invoiceChannel?: Exclude<PegolottiInvoiceChannel, 'sent-by-email'>
}

/** A portal without readable PDFs may announce email delivery; a shop-wide disable may not. */
function acceptsInvoiceChannel(
  observed: NonNullable<ConnectorDocumentRequirements['invoiceChannel']>,
  declared: PegolottiInvoiceChannel | undefined
): boolean {
  return (
    declared === observed || (declared === 'sent-by-email' && observed !== 'disabled-by-supplier')
  )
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
  const channel = observed.invoiceChannel
  if (
    channel &&
    manifest.version === 1 &&
    manifest.invoiceImport?.mode === 'manual' &&
    !acceptsInvoiceChannel(channel, manifest.invoiceImport.channel)
  ) {
    issues.push({
      path: ['invoiceImport', 'channel'],
      code: 'observed-capability-omitted',
      message:
        channel === 'disabled-by-supplier'
          ? 'Le fournisseur désactive les factures sur ce compte : déclare invoiceImport.channel « disabled-by-supplier ».'
          : `Le portail a été vérifié : déclare invoiceImport.channel « ${channel} », ou « sent-by-email » si une page du fournisseur annonce l’envoi des factures par e-mail.`
    })
  }
  return issues
}
