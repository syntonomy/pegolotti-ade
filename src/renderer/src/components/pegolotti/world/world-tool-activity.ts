import { pegolottiSupplierName } from '../../../../../shared/pegolotti'
import { getPegolottiPortalSupplier } from '../../../../../shared/pegolotti-portal-preview'
import { PEGOLOTTI_REQUEST_CONNECTOR_TOOL } from '../../../../../shared/pegolotti-connector-checklist'
import { PEGOLOTTI_REVIEW_INVOICE_TOOL } from '../../../../../shared/pegolotti-invoice-review'
import { PEGOLOTTI_PROMOTION_RUN_TOOL } from '../../../../../shared/pegolotti-promotion-run-card'
import {
  PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL,
  PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
  PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
  PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL,
  PEGOLOTTI_MCP_NAME
} from '../../../../../shared/pegolotti-supplier-chat'
import { PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL } from '../../../../../shared/pegolotti-catalogue-search'
import {
  PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL,
  PEGOLOTTI_PREVIEW_RECIPE_NEEDS_TOOL,
  PEGOLOTTI_READ_RECIPE_TOOL
} from '../../../../../shared/pegolotti-recipe-chat'
import { PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL } from '../../../../../shared/pegolotti-stock-chat'
import { PEGOLOTTI_PROPOSE_TREASURY_TOOL } from '../../../../../shared/pegolotti-treasury-budget'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'

export type WorldToolActivity = Pick<
  PegolottiWorldActor,
  'action' | 'activity' | 'portalSupplierId' | 'worksite'
>

const toolActions = new Map<string, WorldToolActivity>([
  [
    'calculer_preparation_commande',
    { action: 'Calcule la répartition des achats', activity: 'calculation' }
  ],
  ['consulter_article_magasin', { action: 'Consulte un article du magasin', activity: 'catalog' }],
  [
    'consulter_commandes_fournisseur',
    { action: 'Consulte les commandes fournisseur', activity: 'document' }
  ],
  ['consulter_panier_fournisseur', { action: 'Consulte un panier fournisseur', activity: 'cart' }],
  [
    'examiner_paniers_preparation',
    { action: 'Vérifie les paniers de la préparation', activity: 'cart' }
  ],
  [
    'consulter_projection_tresorerie',
    { action: 'Vérifie la trésorerie de la préparation', activity: 'calculation' }
  ],
  ['consulter_stock_article', { action: 'Consulte le registre des stocks', activity: 'document' }],
  [
    PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL,
    { action: 'Prépare un ajustement du stock', activity: 'document' }
  ],
  [
    'enregistrer_conditions_fournisseur',
    { action: 'Enregistre les conditions déclarées', activity: 'document' }
  ],
  [
    'historique_prix_fournisseur',
    { action: 'Consulte l’historique des prix', activity: 'catalog' }
  ],
  ['lire_budget_tresorerie', { action: 'Consulte le budget disponible', activity: 'calculation' }],
  [
    'lire_conditions_declarees_fournisseur',
    { action: 'Lit les conditions fournisseur déclarées', activity: 'document' }
  ],
  ['lire_facture_fournisseur', { action: 'Lit une facture fournisseur', activity: 'document' }],
  [
    PEGOLOTTI_REVIEW_INVOICE_TOOL,
    { action: 'Vérifie les lignes d’une facture', activity: 'document' }
  ],
  [PEGOLOTTI_READ_RECIPE_TOOL, { action: 'Lit une fiche technique', activity: 'document' }],
  [
    PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL,
    { action: 'Prépare une fiche à partir du document', activity: 'document' }
  ],
  [
    PEGOLOTTI_PREVIEW_RECIPE_NEEDS_TOOL,
    { action: 'Calcule les ingrédients nécessaires', activity: 'calculation' }
  ],
  [
    'lire_preparation_commande',
    { action: 'Consulte la préparation de commande', activity: 'document' }
  ],
  [
    'lister_articles_achetes',
    { action: 'Consulte les achats du restaurant', activity: 'document' }
  ],
  [
    'lister_factures_fournisseur',
    { action: 'Consulte les factures fournisseur', activity: 'document' }
  ],
  ['preparer_connexion_fournisseur', { action: 'Prépare une connexion fournisseur' }],
  ['lancer_releve_fournisseur', { action: 'Démarre un relevé fournisseur', activity: 'catalog' }],
  [
    PEGOLOTTI_REQUEST_CONNECTOR_TOOL,
    { action: 'Confie la création d’un connecteur', activity: 'document' }
  ],
  [
    PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL,
    { action: 'Confie le suivi à l’Agent Factures', activity: 'document' }
  ],
  [
    PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
    { action: 'Confie le suivi à l’Agent Commandes', activity: 'document' }
  ],
  [
    PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
    { action: 'Confie la préparation à l’Agent Achats', activity: 'calculation' }
  ],
  [
    PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL,
    { action: 'Confie le suivi à l’Agent Stocks', activity: 'document' }
  ],
  [
    PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL,
    { action: 'Confie la recherche à l’Agent Fournisseurs', activity: 'catalog' }
  ],
  [
    'preparer_modification_panier_fournisseur',
    { action: 'Prépare une modification de panier', activity: 'cart' }
  ],
  [
    'proposer_rapprochement_produit',
    { action: 'Propose un rapprochement de produits', activity: 'catalog' }
  ],
  [
    'proposer_conditions_declarees_fournisseur',
    { action: 'Prépare les règles commerciales', activity: 'calculation' }
  ],
  [
    'proposer_quantite_preparation_commande',
    { action: 'Prépare une nouvelle quantité', activity: 'calculation' }
  ],
  [
    PEGOLOTTI_PROPOSE_TREASURY_TOOL,
    { action: 'Prépare une proposition de budget', activity: 'calculation' }
  ],
  [
    PEGOLOTTI_PROMOTION_RUN_TOOL,
    { action: 'Consulte le résultat du relevé de promotions', activity: 'catalog' }
  ],
  [
    'rechercher_candidats_catalogue',
    { action: 'Cherche des références dans le catalogue', activity: 'catalog' }
  ],
  [
    'rechercher_catalogue_fournisseur',
    { action: 'Consulte le catalogue fournisseur', activity: 'catalog' }
  ],
  ['rechercher_prix_fournisseur', { action: 'Consulte les prix fournisseur', activity: 'catalog' }]
])

export function worldToolActivity(tool: string | undefined): WorldToolActivity {
  const portalSupplierId = getPegolottiPortalSupplier(tool)
  if (portalSupplierId) {
    return {
      action: 'Consulte le portail du fournisseur',
      activity: 'browser',
      portalSupplierId,
      worksite: {
        supplierId: portalSupplierId,
        supplierName: pegolottiSupplierName(portalSupplierId)
      }
    }
  }
  const prefix = `${PEGOLOTTI_MCP_NAME}/`
  const name = tool?.startsWith(prefix) ? tool.slice(prefix.length) : tool
  return (name ? toolActions.get(name) : undefined) ?? { action: 'Travaille sur une demande' }
}
