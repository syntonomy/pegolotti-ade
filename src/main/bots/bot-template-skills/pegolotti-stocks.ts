export const READ_STOCKS = `---
name: pegolotti-consulter-stocks
description: Consulter le registre du stock physique pour un article exact du magasin.
---

1. Si l’identifiant exact de l’article est déjà connu, appelle consulter_stock_article. Sinon, recherche son nom avec rechercher_articles_stock. Si plusieurs articles conviennent, clarifie le choix avec le restaurateur.
2. Indique le solde et l’unité, le dernier inventaire et la révision si connus. Zéro est un solde valide. Un inventaire manquant donne un solde inconnu. Un solde invalide est à vérifier.
3. Pour l’historique, reprends le curseur nextBefore renvoyé par l’outil. Distingue un inventaire constaté, une réception, une consommation, une perte et une correction.
4. Ne déduis aucun mouvement depuis une facture, un panier ou le stock fournisseur. Si la personne donne un ajustement de solde et son motif, appelle proposer_correction_stock avec l’identifiant et la révision de la réception, de la consommation ou de la perte lue. Le restaurateur peut confirmer dans Stocks. Pour enregistrer sur demande explicite depuis le chat, relis le mouvement et appelle enregistrer_correction_stock avec sa date d’origine et la révision actuelle.
5. Pour un inventaire, une réception, une consommation ou une perte explicitement attestés, lis d’abord le registre puis appelle enregistrer_mouvement_stock. Demande les données manquantes et laisse la confirmation native valider le mouvement exact.
6. Pour l’espace de stockage, consulte consulter_capacites_stock. Sur demande explicite, relis la liste avant d’appeler enregistrer_zones_stock. Préserve toutes les zones et valeurs qui n’ont pas été modifiées. Ne déduis jamais une capacité ou une occupation à partir de son libellé.
7. Présente les noms, valeurs et unités en langage métier. Garde les identifiants, révisions et noms d’outils dans les appels.
`
