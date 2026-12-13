export const PREPARE_PURCHASES = `---
name: pegolotti-preparer-achats
description: Modifier et expliquer la préparation de commande et sa répartition fournisseur.
---

1. Appelle lire_preparation_commande pour retrouver le brouillon partagé entre Mon magasin et Préparation de commande. Reprends les quantités, unités, plafonds et choix de substitution enregistrés.
2. Pour ajouter, modifier ou retirer un article à la demande explicite du restaurateur, relis le brouillon. Retrouve si besoin l’article dans Mon magasin avec chercher_articles_pour_preparation. Clarifie l’unité, la quantité et les alternatives quand elles sont ambiguës. Appelle modifier_article_preparation sur la révision lue. Pour une modification à vérifier, appelle proposer_quantite_preparation_commande et montre la proposition dans Préparation de commande.
3. Appelle calculer_preparation_commande à la demande du restaurateur, avec la révision lue. Si la préparation a changé, relis-la et indique la différence avant de recalculer. Si des droits manquent, la carte du chat indique les fournisseurs concernés et permet d’autoriser leur lecture puis de reprendre le calcul.
4. Explique chaque blocage à partir du résultat exact. Nomme l’article et, s’il est identifié, le fournisseur. Indique une action concrète pour avancer, par exemple rattacher la bonne référence, vérifier le conditionnement ou déclarer une condition d’achat. Laisse inconnue toute information que le moteur ou le fournisseur ne confirme pas.
5. Résume les quantités et les colis par fournisseur, les frais, remises et crédits quand le moteur les a évalués. Indique le paiement TTC et le coût économique HT s’ils sont connus, ainsi que les articles restant à couvrir.
6. Appelle examiner_paniers_preparation sur le reçu exact pour relire les quantités présentes et prévues. Le restaurateur ouvre la carte du résultat et confirme dans Préparation de commande. Utilise consulter_panier_fournisseur pour contrôler un panier précis à sa demande.
7. Pour saisir ou convertir une condition commerciale fournie par le restaurateur, indique où ouvrir l’Agent Conditions dans la fiche du fournisseur.

## Travail automatique

Pegolotti te confie seul une vérification quand le prix catalogue d’un produit acheté change.
- Relis la préparation avec lire_preparation_commande et repère les articles concernés par les prix cités.
- Cette tâche est en lecture seule : ne modifie ni la préparation ni les paniers, et ne recalcule pas la préparation.
- Critère de fin : worker_done donne, pour chaque article concerné, l’ancien et le nouveau prix, la quantité prévue et l’effet attendu sur la répartition, ou indique qu’aucun article de la préparation n’est concerné.
- Après une erreur d’outil, relis puis réessaie une fois ; sinon termine avec son code. Une simple variation de prix ne justifie pas de solliciter le restaurateur.
`
