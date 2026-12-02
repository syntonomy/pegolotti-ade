import { isPegolottiLiveSupplierId, type PegolottiSupplier } from '../../../../shared/pegolotti'
import {
  supplierWorkKindLabel,
  type PegolottiSupplierWork
} from '../../../../shared/pegolotti-supplier-collection-activity'

export function trainingSupplierConnection(
  suppliers: readonly PegolottiSupplier[],
  work: readonly PegolottiSupplierWork[]
) {
  const waiting = suppliers.filter(
    (supplier) =>
      isPegolottiLiveSupplierId(supplier.id) &&
      !supplier.connectorArchived &&
      supplier.connector?.session === 'portal' &&
      (supplier.connectionStatus === 'needs_login' ||
        supplier.connectionStatus === 'awaiting_login' ||
        supplier.connectionStatus === 'failed')
  )
  const blocked = work.find(
    ({ supplierId, phase }) =>
      ['queued', 'waiting', 'paused', 'unavailable'].includes(phase) &&
      waiting.some(({ id }) => id === supplierId)
  )
  const supplier = blocked
    ? waiting.find(({ id }) => id === blocked.supplierId)
    : work.some(({ phase }) => phase === 'running')
      ? undefined
      : waiting[0]
  if (!supplier || !isPegolottiLiveSupplierId(supplier.id)) {
    return undefined
  }
  const { id: supplierId, name, connectionStatus } = supplier
  return {
    supplierId,
    blockedSupplierId: blocked?.supplierId,
    note: blocked
      ? `${supplierWorkKindLabel(blocked.kind)} · ${name} attend une connexion vérifiée.`
      : connectionStatus === 'failed'
        ? `La connexion à ${name} doit être revérifiée.`
        : `${name} attend une connexion.`,
    steps:
      connectionStatus === 'failed'
        ? [
            'Dans la fiche, clique sur « Vérifier la connexion ».',
            'Si Pegolotti te demande de te reconnecter, ouvre le portail depuis cette fiche.',
            'Consulte ensuite l’état du relevé.'
          ]
        : connectionStatus === 'awaiting_login'
          ? [
              'Termine la connexion dans la fenêtre du fournisseur.',
              'Dans la fiche, clique sur « J’ai terminé, vérifier ».',
              'Suis le relevé dans la même fiche après la vérification.'
            ]
          : [
              'Ouvre la connexion depuis la fiche de ce fournisseur.',
              'Identifie-toi dans le portail puis reviens dans Pegolotti.',
              'Une fois la session vérifiée, consulte l’état du relevé dans cette fiche.'
            ],
    action: `Ouvrir la connexion de ${name}`
  }
}
