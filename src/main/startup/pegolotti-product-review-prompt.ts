import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { PEGOLOTTI_LOCAL_IDENTITY_POLICY } from '../../shared/pegolotti-store-review'
import type { ProductReviewDelivery } from '../pegolotti/restaurant-product-review-work'
import type { PegolottiStoreReplacementRules } from '../../shared/pegolotti-restaurant-store'

export function pegolottiProductReviewPrompt(
  delivery: ProductReviewDelivery,
  suppliers: readonly PegolottiLiveSupplierId[],
  rules: PegolottiStoreReplacementRules | null = null
): string {
  const context = {
    articleId: delivery.article.id,
    revision: delivery.revision,
    ...(delivery.localRevision && { localRevision: delivery.localRevision })
  }
  const introduction = [
    'Reprends la phase confiée de Mon magasin. Utilise le skill pegolotti-rapprocher-produits et uniquement les outils métier Pegolotti.',
    'Au début de cette nouvelle affectation, appelle lire_instructions_assistant avec {"nom":"pegolotti-rapprocher-produits","complet":true} avant de lire ou comparer les articles. Recharge ainsi le skill actuel de la méthode annoncée ci-dessous, même si tu as lu une version antérieure dans cette conversation ; son ancien contenu mémorisé ne remplace pas cette lecture.',
    JSON.stringify({
      ...context,
      methodeIdentite: {
        revision: PEGOLOTTI_LOCAL_IDENTITY_POLICY,
        skill: 'pegolotti-rapprocher-produits'
      },
      phase: delivery.phase ?? 'catalogue',
      name: delivery.article.name,
      unit: delivery.article.unit,
      articlesApparentes: delivery.relatedArticleIds ?? [],
      fournisseurs:
        (delivery.phase !== 'local-duplicates' && delivery.remainingSuppliers) || suppliers,
      fournisseursHistoriqueLocal: delivery.localSuppliers,
      revue: context
    })
  ]
  if (delivery.phase === 'local-duplicates') {
    return [
      ...introduction,
      'Priorité : unifier les doublons déjà présents. Lis le sujet et TOUS les articlesApparentes avec consulter_article_magasin en recopiant revue ci-dessus à chaque lecture. comparison:true désigne un voisin, pas une affectation remplacée.',
      'Cette phase inclut les achats et références conservés des fournisseurs archivés. Leurs preuves sont locales ; ne demande ni connexion, ni import, ni portail à ces fournisseurs. Seuls les fournisseurs actifs indiqués dans fournisseurs peuvent faire l’objet d’une recherche catalogue.',
      'Compare leurs références, achatsSources et faits précis : marque, gamme, recette, parfum et unité. Les formats et lots restent sur les références fournisseur. Une quantité par colis encore inconnue ne suffit pas à séparer deux articles du même produit ; conserve la réserve de conversion.',
      'Applique les identités documentées avec proposer_rapprochement_produit. Ancre d’abord un achat dépourvu de référence à partir de son sélecteur achat exact ; une recherche catalogue ciblée est permise pour retrouver cette référence. Traite chaque voisin : fusion appliquée et relue, produit distinct avec preuve, ou ambiguïté métier précise restant à résoudre. Ne développe pas la recherche d’alternatives à cette phase.',
      'Relis les articles après application. Une proposition en attente n’est pas une fusion. Ne fabrique ni preuve ni conversion ; corrige les erreurs techniques et relis leurs reçus avant de poursuivre.',
      'Conclue avec conclure_revue_article_magasin : articleId, revision et localRevision exactement confiés, phase local-duplicates, results contenant une entrée pour CHAQUE voisin (articleId, outcome merged/distinct/unresolved, evidence), summary, examinedSuppliers réellement lus et outcome reviewed, no-match ou needs-review. Une erreur de lecture ou publication n’est jamais une ambiguïté métier. Le système vérifie les lectures et la fusion effective avant le reçu.',
      'Arrête ce tour après le reçu métier ; ADE distribuera les autres familles avant la revue catalogue. Si le reçu est superseded, termine le tour sans adopter une autre affectation.'
    ].join('\n')
  }
  return [
    ...introduction,
    delivery.remainingSuppliers
      ? 'Lis cet article avec consulter_article_magasin et ses références existantes. Il a déjà été examiné chez ses autres fournisseurs : recherche les candidats uniquement chez les fournisseurs indiqués, ajoutés depuis. Une recherche peut légitimement ne rien trouver ; une erreur de lecture doit être corrigée et ne compte jamais comme une recherche terminée.'
      : 'Lis cet article avec consulter_article_magasin et ses références existantes. Recherche ensuite les candidats chez chacun des fournisseurs indiqués, y compris le fournisseur d’origine. Une recherche peut légitimement ne rien trouver ; une erreur de lecture doit être corrigée et ne compte jamais comme une recherche terminée.',
    'Compare toutes les références pertinentes et leurs preuves ; conserve les différences de marque, recette, format et conditionnement. Enregistre les résultats étayés avec proposer_rapprochement_produit, en regroupant les offres par article. Les liens sûrs seront appliqués et les ambiguïtés resteront visibles.',
    rules
      ? `Règles de remplacement fixées par le restaurateur : ${JSON.stringify({ marque: rules.brand === 'same-brand' ? 'même marque obligatoire' : 'toute marque acceptée', format: rules.size === 'same-size' ? 'même poids ou volume unitaire' : 'poids ou volume proche accepté' })}. Applique-les toi-même aux alternatives : propose sans réserve celles qui les respectent et n’enregistre pas celles qui les enfreignent. Ne demande jamais au restaurateur si une alternative convient ; réserve « À vérifier » aux vrais doutes d’identité.`
      : 'Le restaurateur n’a pas encore fixé ses règles de remplacement : seul un remplacement strictement identique (même marque, même poids ou volume unitaire, même conditionnement) est appliqué. Enregistre les autres alternatives plausibles comme suggestions, sans lui poser de question sur sa préférence.',
    'Après les lectures et résultats enregistrés, appelle conclure_revue_article_magasin avec exactement articleId et revision ci-dessus, examinedSuppliers contenant tous les fournisseurs indiqués, un résumé des liens appliqués et réserves, et outcome reviewed, no-match ou needs-review. needs-review est réservé à ce qui demande une décision du restaurateur : une quantité par colis non publiée par le fournisseur ou des suggestions d’alternatives restent des réserves d’un article reviewed. Aucun reçu de conclusion ne doit être publié si un outil a échoué et n’a pas été repris avec succès.',
    'Traite cet article jusqu’au reçu métier ; le système distribue ensuite le suivant. Pour les outils paginés, limite ne dépasse jamais 20 et les pages suivantes utilisent decalage.',
    'Reprends une recherche via consulter_article_magasin.revueAutomatique.searches : utilise le même query et nextOffset pour poursuivre ses pages. Une couverture partielle exige outcome needs-review avec incompleteReason précis ; une lecture failed, paused, idle ou running ne permet jamais de conclure.'
  ].join('\n')
}
