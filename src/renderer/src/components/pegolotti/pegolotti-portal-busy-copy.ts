import type { PegolottiSupplierPortalBusy } from '../../../../shared/pegolotti-supplier-collection-activity'

const portalBusyLabels: Record<PegolottiSupplierPortalBusy['kind'], string> = {
  catalogue: 'Import du catalogue en cours',
  promotions: 'Relevé des promotions en cours',
  collection: 'Relevé fournisseur en cours',
  invoices: 'Relevé des factures en cours',
  orders: 'Relevé des commandes en cours',
  'metro-backfill': 'Rattrapage des factures en cours',
  cart: 'Mise à jour du panier en cours',
  connection: 'Vérification de la connexion en cours'
}

const number = new Intl.NumberFormat('fr-FR').format

export function supplierPortalBusyLabel(kind: PegolottiSupplierPortalBusy['kind']): string {
  return portalBusyLabels[kind]
}

export function supplierPortalBusyProgress({
  kind,
  progress
}: PegolottiSupplierPortalBusy): string | null {
  if (kind !== 'catalogue' || !progress || progress.count === 0) {
    return null
  }
  const unit = progress.unit === 'variants' ? 'variante' : 'référence'
  const noun =
    progress.count > 1 || (progress.total ?? 0) > 1 ? `${unit}s examinées` : `${unit} examinée`
  const count = number(progress.count)
  return progress.total === null
    ? `${count} ${noun}`
    : `${count} ${noun} sur ${number(progress.total)}`
}
