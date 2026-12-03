import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'

export function caseReviewPrompt({
  supplierId,
  caseId,
  evidenceRevision
}: SupplierOrderCatalogueCaseRef): string {
  return [
    'Examine ce dossier de rapprochement de commande de Pegolotti.',
    'Lis les preuves exactes avec consulter_cas_rapprochement_commande et les paramètres suivants.',
    JSON.stringify({ fournisseur: supplierId, cas: caseId, revision: evidenceRevision }),
    'Distingue produit identique, conditionnement différent et alternative. Ne propose que les références attestées dans ce dossier.',
    'Le motif label-candidates-to-review indique des libellés proches à comparer. Vérifie les caractéristiques et le format avant de qualifier le lien.',
    'Enregistre la conclusion uniquement avec conclure_examen_commande en reprenant exactement ces identifiants.',
    JSON.stringify({ supplierId, caseId, evidenceRevision }),
    'Si les preuves ne permettent pas de proposer un rapprochement, indique un motif précis avec la conclusion insufficient-evidence.'
  ].join('\n')
}
