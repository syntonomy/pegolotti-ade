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
    'Si articleId est absent et storeCandidates est renseigné, cet achat attend un choix avant toute création dans Mon magasin. Lis les articles candidats et leurs références ; décide si la ligne achetée correspond à l’un d’eux. Les candidats sont des pistes, jamais une preuve d’identité.',
    'Pour ce choix utilise outcome store-product avec target {kind:existing,productId} ou {kind:new,name,unit}, et evidence citant les différences ou preuves qui justifient ce choix. Ne crée un article que si aucun candidat existant ne correspond. Ce choix enregistre le rattachement de la ligne achetée ; ne lance pas une revue exhaustive d’alternatives avant de résoudre cet import.',
    'catalogueStatus indique la disponibilité du catalogue. Un catalogue absent ou en cours n’empêche pas de décider depuis la ligne achetée et les articles existants ; ne prétends pas avoir vérifié un catalogue qui n’est pas prêt.',
    'Distingue produit identique, conditionnement différent et alternative. Ne propose que les références attestées dans ce dossier.',
    'Le motif label-candidates-to-review indique des libellés proches à comparer. Vérifie les caractéristiques et le format avant de qualifier le lien.',
    'Enregistre la conclusion uniquement avec conclure_examen_commande en reprenant exactement ces identifiants.',
    JSON.stringify({ supplierId, caseId, evidenceRevision }),
    'Si les preuves ne permettent pas de proposer un rapprochement, indique un motif précis avec la conclusion insufficient-evidence.'
  ].join('\n')
}
