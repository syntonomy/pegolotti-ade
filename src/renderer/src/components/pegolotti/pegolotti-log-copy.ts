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
  startup: 'Démarrage',
  get cart() {
    return translate('pegolotti.logs.operationCart', 'Supplier cart')
  },
  get agent() {
    return translate('pegolotti.logs.operationAgent', 'Pegolotti agents')
  }
}
export const categoryLabels: Record<PegolottiLog['category'], string> = {
  action: 'Action requise',
  warning: 'À suivre',
  incident: 'Défaut à diagnostiquer',
  get activity() {
    return translate('pegolotti.logs.categoryActivity', 'Recorded activity')
  }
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
  },
  get 'cart-changed'() {
    return translate('pegolotti.logs.cartChanged', 'Cart changed on the supplier portal')
  },
  get 'agent-usage-limit'() {
    return translate('pegolotti.logs.agentUsageLimit', 'Agents paused: AI account out of quota')
  },
  get 'agent-sharing-required'() {
    return translate('pegolotti.logs.agentSharingRequired', 'Agents paused: AI sharing to allow')
  },
  get 'agent-question'() {
    return translate('pegolotti.logs.agentQuestion', 'An agent is waiting for your answer')
  },
  get 'agent-recovery-paused'() {
    return translate('pegolotti.logs.agentRecoveryPaused', 'Automatic recovery paused')
  },
  get 'agent-app-correction'() {
    return translate('pegolotti.logs.agentAppCorrection', 'Agent stopped by a Pegolotti limit')
  },
  get 'agent-tool-failed'() {
    return translate('pegolotti.logs.agentToolFailed', 'An agent could not read Pegolotti data')
  },
  get 'agent-task-closed'() {
    return translate(
      'pegolotti.logs.agentTaskClosed',
      'Agent task closed after 24 hours without activity'
    )
  }
}
