import type {
  AutomationRunStatus,
  SupplierCollectionRunSummary
} from '../../../../../shared/automations/history/automation-run'

const outcomeLabels = {
  done: 'Terminée',
  partial: 'Partielle',
  failed: 'Échec',
  needs_login: 'Connexion requise',
  interrupted: 'Interrompue'
} as const

export function supplierCollectionStatusLabel(
  status: AutomationRunStatus,
  outcome?: SupplierCollectionRunSummary['status']
): string | undefined {
  if (outcome) {
    return outcomeLabels[outcome]
  }
  return status === 'skipped_needs_interactive_auth' ? 'Connexion requise' : undefined
}

export function formatSupplierCollectionCounts(
  result: SupplierCollectionRunSummary,
  intlLocale: string
): string | null {
  const { priceCount, priceChanges, invoiceCount } = result
  const number = new Intl.NumberFormat(intlLocale)
  const counts = [
    priceCount === null
      ? null
      : `${number.format(priceCount)} ${priceCount === 1 ? 'prix relevé' : 'prix relevés'}`,
    priceChanges === null
      ? null
      : `${number.format(priceChanges)} ${priceChanges === 1 ? 'variation' : 'variations'}`,
    invoiceCount === null
      ? null
      : `${number.format(invoiceCount)} ${invoiceCount === 1 ? 'nouveau PDF' : 'nouveaux PDF'}`
  ]
  return counts.filter((count) => count !== null).join(' · ') || null
}
