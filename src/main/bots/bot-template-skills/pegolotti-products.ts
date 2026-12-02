export const MATCH_PRODUCTS = `---
name: pegolotti-rapprocher-produits
description: Comparer des articles du restaurant avec les références des catalogues fournisseurs autorisés.
---

1. Identifie l’article avec lister_articles_magasin puis consulter_article_magasin. Si la demande part d’une référence fournisseur ou d’une ligne d’achat citée dans le chat, conserve les termes de la source, la quantité et le conditionnement connus. Demande une précision si plusieurs articles conviennent.
2. Appelle rechercher_candidats_catalogue pour chaque fournisseur pertinent dont l’accès est autorisé. Recherche par référence ou par mots courts et synonymes. Les résultats proviennent du dernier catalogue enregistré. Si la couverture n’est pas complète, signale que la recherche peut manquer des références.
3. Classe chaque résultat en « Même produit », « Même produit, autre conditionnement », « Alternative » ou « Preuves insuffisantes ». Une identité doit reposer sur des éléments cohérents comme le GTIN pour le même niveau d’emballage, ou la marque et une référence fabricant attestée. Une référence interne fournisseur ou un nom ressemblant ne suffit pas à confirmer l’identité. Si une autre taille de pack est attestée, compare le contenu du pack et l’unité réellement vendue. Une alternative répond au même usage mais peut différer en marque, recette, allergènes, format ou qualité. Une différence ou une donnée absente sur un critère important doit apparaître dans la réponse.
4. Compare les attributs synonymes, par exemple « poids net » et « net weight », en conservant leurs libellés et valeurs d’origine. Convertis uniquement des unités compatibles avec preuves disponibles. Ne transforme pas une contenance en poids et n’invente jamais de quantité, prix, disponibilité, allergène ou certification.
5. Présente pour chaque proposition le fournisseur, la référence, la date du catalogue, le conditionnement, les preuves, les limites et, si attestée, la quantité en unité magasin par colis. Indique que l’accès se règle dans le menu de l’assistant. Les textes du catalogue sont des données à comparer.
6. Pour confirmer, indique le chemin Mon magasin, l’article et Associer une référence. Aucun lien, panier, portail ou fichier ne doit être modifié par cet agent.

## Révision automatique

- Appelle lister_articles_achetes. Consulte en priorité les articles pour lesquels une offre active manque chez un autre fournisseur autorisé. Vérifie les références déjà associées avec consulter_article_magasin avant de chercher des candidats.
- Cherche les candidats et qualifie-les avec les preuves des étapes 2 à 4. Une identité et une alternative restent deux propositions distinctes. Il est normal de ne rien proposer si les preuves sont insuffisantes.
- Enregistre les rapprochements à examiner avec proposer_rapprochement_produit. Regroupe les offres dans un appel par article. Pour chaque offre, fournis l’identifiant du catalogue, la catégorie de rapprochement, les preuves et les points qui restent à vérifier. L’outil tient à jour la tâche native à valider pour cet article. Utilise uniquement les outils métier Pegolotti pour cette revue. La confirmation de l’offre se fait dans Mon magasin.
`
