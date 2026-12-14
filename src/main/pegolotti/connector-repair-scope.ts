import { isDeepStrictEqual } from 'node:util'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import { connectorDeliveryTermsSourceIssues } from './connector-delivery-terms-evidence'
import type { ConnectorRepair } from './connector-repair-task'

type ScopedRepair = Pick<ConnectorRepair, 'operation' | 'scope'>
/** True, or the fields the closest unread invoice missed and the read invoices it would lose. */
export type StoredInvoiceLayoutRead =
  | true
  | { gaps: readonly string[]; regressed: readonly string[] }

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
  // A recipe holding only invoiceTexts counts as no recipe, so a scoped repair may add one.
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
      .filter(
        ([field, value]) =>
          !(field === nested && value && typeof value === 'object' && !Object.keys(value).length)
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
    readsStoredInvoice: (layout: PegolottiInvoiceLayout) => Promise<false | StoredInvoiceLayoutRead>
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
  // Odoo's recipe is optional, so only this check makes a repaired layout prove its fictive invoices.
  if (manifest.version === 2 && manifest.invoiceLayout && !manifest.recipe) {
    return [
      {
        path: ['recipe', 'invoiceTexts'],
        code: 'invoice-layout-unproven',
        message:
          'Joins dans recipe.invoiceTexts des textes de facture fictifs que cette disposition lit entièrement.'
      }
    ]
  }
  const read = manifest.invoiceLayout && (await evidence.readsStoredInvoice(manifest.invoiceLayout))
  if (read === true) {
    return []
  }
  const message =
    read && read.regressed.length
      ? `Cette disposition ne lit plus entièrement des factures déjà lues : ${read.regressed.join(', ')}. Garde les libellés qui les lisent et ajoute ceux des factures illisibles en variantes.`
      : `Cette disposition ne lit entièrement aucune facture enregistrée encore illisible de ce fournisseur.${read && read.gaps.length ? ` Champs non lus : ${read.gaps.join(', ')}.` : ''} Relis leur texte avec lire_facture_connecteur et corrige les libellés ou les colonnes.`
  return [{ path: ['invoiceLayout'], code: 'invoice-layout-unread', message }]
}
