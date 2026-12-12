import type { PegolottiLog, PegolottiLogCode } from '../../../../shared/pegolotti-logs'
import { translate } from '@/i18n/i18n'

export const operationLabels: Record<PegolottiLog['operation'], string> = {
  connection: 'Connexion',
  catalogue: 'Catalogue',
  promotions: 'Promotions',
  collection: 'Relevé fournisseur',
  orders: 'Historique des commandes',
  'invoice-list': 'Liste des factures',
  'invoice-download': 'Téléchargement des factures',
  'invoice-analysis': 'Lecture des factures',
  startup: 'Démarrage'
}
export const categoryLabels: Record<PegolottiLog['category'], string> = {
  action: 'Action requise',
  warning: 'À suivre',
  incident: 'Défaut à diagnostiquer'
}

export const pegolottiLogLabels: Record<PegolottiLogCode, string> = {
  'login-required': 'Connexion fournisseur à vérifier',
  'portal-access-denied': 'Accès refusé par le fournisseur',
  'invoice-unreadable': 'Facture à vérifier',
  'product-unavailable': 'Fiches retirées du portail',
  'partial-coverage': 'Résultat partiel',
  'download-deferred': 'Téléchargement reporté',
  'temporary-unavailable': 'Service fournisseur temporairement indisponible',
  'operation-failed': 'Opération interrompue',
  'incompatible-response': 'Réponse du portail incompatible',
  'pagination-inconsistent': 'Ordre des pages incohérent',
  'startup-failed': 'Les fournisseurs n’ont pas pu démarrer',
  // A getter, so the label follows the interface language at each read.
  get 'session-restore-failed'() {
    return translate(
      'pegolotti.supplierCredentials.sessionRestoreFailedLabel',
      'Saved supplier session not restored'
    )
  }
}
