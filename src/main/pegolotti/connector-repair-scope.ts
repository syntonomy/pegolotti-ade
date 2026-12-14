import { isDeepStrictEqual } from 'node:util'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import { connectorDeliveryTermsSourceIssues } from './connector-delivery-terms-evidence'
import type { ConnectorRepair } from './connector-repair-task'
import { connectorInvoiceReading } from './odoo-invoice-layout'

type ScopedRepair = Pick<ConnectorRepair, 'operation' | 'scope'>
/** A stored invoice read today that a layout would stop reading, and the fields it would miss. */
export type StoredInvoiceRegression = { id: string; number: string | null; gaps: readonly string[] }
/**
 * True; nothing-unread when every stored invoice is already read; else the fields the closest
 * unread invoice missed and the read invoices the layout would lose.
 */
export type StoredInvoiceLayoutRead =
  | true
  | 'nothing-unread'
  | { gaps: readonly string[]; regressed: readonly StoredInvoiceRegression[] }

export const invoiceLayoutLabelMatching =
  'Chaque liste de libellés donne des variantes : une seule suffit. La comparaison ignore la casse, les accents, la ponctuation et les espaces, et un libellé imprimé deux fois de suite est déjà reconnu ; ne recopie pas ces doublons. Chaque cellule de lines.header peut aussi être doublée à l’impression, et lines.header accepte une liste d’en-têtes quand le tableau est imprimé dans plusieurs langues ou éditions. Ajoute les libellés nouveaux aux variantes existantes plutôt que de les remplacer.'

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
  // The inherited layout also says whether anything is left to repair.
  const reading = connectorInvoiceReading(manifest)
  const read = reading ? await evidence.readsStoredInvoice(reading.layout) : false
  if (read === 'nothing-unread') {
    return [
      {
        path: ['invoiceLayout'],
        code: 'invoice-analysis-nothing-to-repair',
        message:
          'Toutes les factures enregistrées de ce fournisseur sont déjà lues entièrement par la disposition en vigueur : il ne reste rien à réparer. Termine sans livrer de manifeste et indique-le dans ton rapport.'
      }
    ]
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
  if (manifest.invoiceLayout && read === true) {
    return []
  }
  const unread = manifest.invoiceLayout && typeof read === 'object' ? read : undefined
  const message = unread?.regressed.length
    ? `Cette disposition ne lit plus entièrement des factures déjà lues : ${unread.regressed.map(({ id, number, gaps }) => `${number ?? id} (facture "${id}", champs perdus : ${gaps.join(', ')})`).join(' ; ')}. Relis-les avec lire_facture_connecteur, garde les libellés qui les lisent et ajoute ceux des factures illisibles en variantes. ${invoiceLayoutLabelMatching}`
    : `Cette disposition ne lit entièrement aucune facture enregistrée encore illisible de ce fournisseur.${unread?.gaps.length ? ` Champs non lus : ${unread.gaps.join(', ')}.` : ''} Relis leur texte avec lire_facture_connecteur et corrige les libellés ou les colonnes.`
  return [{ path: ['invoiceLayout'], code: 'invoice-layout-unread', message }]
}
