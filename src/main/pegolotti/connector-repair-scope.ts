import { isDeepStrictEqual } from 'node:util'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import { connectorDeliveryTermsSourceIssues } from './connector-delivery-terms-evidence'
import type { ConnectorRepair } from './connector-repair-task'

type ScopedRepair = Pick<ConnectorRepair, 'operation' | 'scope'>

function scopedFields(repair: ScopedRepair): { top: string; nested?: string } | null {
  if (repair.scope === 'delivery-terms') {
    return { top: 'deliveryTerms' }
  }
  return repair.operation === 'invoice-analysis' ? { top: 'invoiceLayout', nested: 'recipe' } : null
}

/** A scoped repair keeps the active, already cart-tested contract outside its own field. */
export function isScopedConnectorRepair(repair: ScopedRepair | undefined): boolean {
  return Boolean(repair && scopedFields(repair))
}

function outsideScope(
  manifest: ConnectorDeliveryManifest | PegolottiConnectorManifest,
  { top, nested }: { top: string; nested?: string }
) {
  return Object.fromEntries(
    Object.entries(manifest)
      .filter(([field]) => field !== top)
      .map(([field, value]) =>
        field === nested && value && typeof value === 'object'
          ? [
              field,
              Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'invoiceTexts'))
            ]
          : [field, value]
      )
  )
}

/** A scoped repair leaves every field of the active manifest outside its scope unchanged. */
export function connectorRepairScopeAllows(
  repair: ScopedRepair | undefined,
  before: ConnectorDeliveryManifest,
  after: PegolottiConnectorManifest
): boolean {
  const fields = repair && scopedFields(repair)
  return !fields || isDeepStrictEqual(outsideScope(before, fields), outsideScope(after, fields))
}

/** The scoped field must rest on what this task read: its own pages or the stored invoices. */
export async function connectorRepairScopeIssues(
  repair: ScopedRepair | undefined,
  manifest: PegolottiConnectorManifest,
  evidence: {
    observedPaths: readonly string[]
    /** True, or the layout fields left unread on the closest stored invoice. */
    readsStoredInvoice: (layout: PegolottiInvoiceLayout) => Promise<boolean | readonly string[]>
  }
): Promise<ConnectorManifestIssue[]> {
  if (repair?.scope === 'delivery-terms') {
    return manifest.deliveryTerms
      ? connectorDeliveryTermsSourceIssues(manifest, evidence.observedPaths)
      : [
          {
            path: ['deliveryTerms'],
            code: 'repair-scope-unchanged',
            message:
              'Cette tâche livre seulement deliveryTerms. Si les pages lues ne les établissent pas, termine sans livrer, explique pourquoi et, si tu as vérifié que le site n’en publie aucune, écris la ligne ADE_DELIVERY_TERMS=NONE_PUBLISHED dans ton rapport.'
          }
        ]
  }
  if (repair?.operation !== 'invoice-analysis') {
    return []
  }
  const read = manifest.invoiceLayout && (await evidence.readsStoredInvoice(manifest.invoiceLayout))
  if (read === true) {
    return []
  }
  const gaps = Array.isArray(read) && read.length ? ` Champs non lus : ${read.join(', ')}.` : ''
  return [
    {
      path: ['invoiceLayout'],
      code: 'invoice-layout-unread',
      message: `Cette disposition ne lit entièrement aucune facture enregistrée de ce fournisseur.${gaps} Relis leur texte avec lire_facture_connecteur et corrige les libellés ou les colonnes.`
    }
  ]
}
