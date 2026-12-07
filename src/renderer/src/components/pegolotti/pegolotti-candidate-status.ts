import type { PegolottiConnectorRequestResult } from '../../../../shared/pegolotti-connector-checklist'
import type {
  PegolottiConnectorRejection,
  PegolottiMaintenanceDeliveryStage,
  PegolottiMaintenanceInspection
} from '../../../../shared/pegolotti-maintenance-validation'

const rejectionMessages: Record<PegolottiConnectorRejection, string> = {
  'manifest-missing': 'La livraison ne contient pas la description du connecteur attendue.',
  'manifest-invalid':
    'La livraison ne correspond pas au portail demandé ou au contrat du connecteur.',
  'portal-preview-missing': 'La livraison doit préciser si le portail peut être affiché en 3D.',
  'checkout-missing': 'La livraison doit préciser si le panier peut être ouvert avant paiement.',
  'recipe-failed': 'La recette du connecteur a échoué.',
  'origin-conflict': 'Un connecteur est déjà actif pour ce portail.',
  'replacement-stale': 'Le connecteur actif a changé pendant cette réparation.',
  'repair-contract-changed':
    'La réparation proposée change la connexion ou les capacités du connecteur.'
}

export function pegolottiConnectorRejectionMessage(reason: string): string | undefined {
  return Object.entries(rejectionMessages).find(([code]) => code === reason)?.[1]
}

const deliveryMessages: Record<PegolottiMaintenanceDeliveryStage, string> = {
  rejected: 'La compilation a échoué à la recette isolée.',
  verified: 'Compilation vérifiée dans un profil de recette isolé.',
  'candidate-pending': 'Vérification du démarrage en cours.',
  installed: 'Démarrage de la nouvelle version vérifié dans le profil attendu.',
  'rollback-pending': 'Vérification du retour à la version précédente en cours.',
  restored: 'Retour à la version précédente vérifié dans le profil attendu.',
  'recovery-needed': 'Une intervention est requise pour rétablir la version précédente.'
}

export function pegolottiCandidateStatus(
  result: PegolottiMaintenanceInspection,
  showCommit = false
): string {
  switch (result.status) {
    case 'desktop-source-reviewed': {
      const release =
        result.delivery === 'verified' && result.signedVersions
          ? `Signature et recette de la version ${result.signedVersions.candidate} vérifiées. Version de retour vérifiée : ${result.signedVersions.incumbent}.`
          : result.delivery
            ? deliveryMessages[result.delivery]
            : 'Recette de la compilation à effectuer en profil isolé.'
      if (!showCommit) {
        return release
      }
      const source = `Correctif Git ${result.source.commit.slice(0, 12)} examiné.`
      const provenance = result.reportedCommitMatchesBase
        ? ''
        : ' Provenance de la compilation signalée à confirmer.'
      return `${source}${provenance} ${release}`
    }
    case 'activated': {
      const text = ['Connecteur disponible dans Fournisseurs.']
      if (result.portalProof) {
        text.push(
          'Connexion et lecture du catalogue vérifiées sur le portail. La commande se prépare directement chez le fournisseur.'
        )
      }
      const proof = result.recipeProof
      if (proof) {
        const orders =
          proof.orders === 'portal' ? 'commandes du portail' : 'commandes reconstituées'
        text.push(
          `Recette isolée réussie pour la connexion, le catalogue, les ${orders} et le panier.`
        )
        if (proof.cartVariants) {
          text.push(
            `Changement de variante indisponible dans le panier. ${proof.cartVariants.reason}`
          )
        }
        if (proof.promotions?.mode === 'catalogue') {
          text.push(
            proof.promotions.coverage === 'partial'
              ? 'Périodes de promotion vérifiées avec une couverture partielle.'
              : 'Ouverture et fin des périodes de promotion vérifiées.'
          )
        } else if (proof.promotions?.mode === 'unavailable') {
          text.push(`Relevé des promotions indisponible. ${proof.promotions.reason}`)
        }
        text.push(
          proof.invoices.mode === 'manual'
            ? `Les factures sont à importer manuellement. L’import PDF a été vérifié. ${proof.invoices.reason}`
            : 'Le téléchargement et la lecture des PDF ont été vérifiés.'
        )
      }
      if (result.portalPreview?.status === 'unsupported') {
        text.push(`Aperçu 3D indisponible. ${result.portalPreview.reason}`)
      } else if (result.portalPreview?.status === 'recipe-verified') {
        text.push('Pegolotti vérifiera le direct dès la connexion au portail.')
      }
      return text.join(' ')
    }
    case 'validating':
      return 'La recette du connecteur est en cours.'
    case 'rejected':
      return rejectionMessages[result.reason]
    case 'checks-required':
      return showCommit
        ? `Commit ${result.commit.slice(0, 12)} vérifié. Tests de livraison requis.`
        : 'La livraison est disponible. Il reste à la tester avant activation.'
    case 'waiting':
      return 'Le résultat de l’agent est en attente.'
    case 'blocked':
      return 'L’origine de la livraison reste à vérifier.'
    case 'failed':
      return 'La livraison a échoué au contrôle.'
  }
}

export function pegolottiConnectorRequestStatus(
  result: Extract<PegolottiConnectorRequestResult, { task: unknown }>
): string {
  if (result.task.status === 'failed' || result.task.status === 'blocked') {
    return 'La tâche a été enregistrée. L’agent n’a pas pu terminer cette tentative.'
  }
  if (result.task.status === 'completed') {
    return 'L’agent a remis sa livraison.'
  }
  return result.agent === 'started'
    ? 'La tâche a été enregistrée et l’Agent Connecteurs a démarré.'
    : 'La demande est enregistrée.'
}
