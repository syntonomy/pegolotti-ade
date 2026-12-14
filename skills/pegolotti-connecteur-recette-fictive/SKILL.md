---
name: pegolotti-connecteur-recette-fictive
description: >-
  Vérifier les scripts et l’intégration d’un connecteur natif Pegolotti sur fixtures
  fictives, avant tout test du compte réel. Utiliser aussi après une modification
  du manifeste qui invalide ses preuves précédentes.
---

# Recette fictive du connecteur

## Prérequis

Lis `consulter_contrat_connecteur({etape:"recette-fictive"})`. Prépare le manifeste
issu des observations et des réponses entièrement fictives reproduisant leurs
structures. Aucun cookie, jeton réel, identifiant de compte ou document client ne
doit être copié dans ces fixtures.

## Test natif

Appelle `tester_manifeste_connecteur` avec `etape:"fictive"`, `manifeste` et `tests`.
Chaque test précise `role`, `input`, `responses`, `expected` et, pour une écriture,
`writes`. Les sorties attendues sont établies indépendamment du programme testé.
Un test négatif utilise `expectedFailure:true` lorsque le refus est attendu ; il ne
remplace pas un cas positif de ce rôle.

Couvre les différences qui changent le résultat : pagination et catégories,
variantes, champs absents, prix et base fiscale, minimum/pas non unitaires,
commandes avec détails et factures indisponibles lorsque ce cas a été observé.
Les missions `commerce` et `promotions` précisent les cas à couvrir pour les
tarifs par mode, leurs unités, les conditionnements et les marqueurs promotionnels.
Vérifie leurs valeurs attendues dans les sorties, y compris les contradictions
sourcées ; un test qui ne conserve que le prix principal ne couvre pas ces champs.
Pour les conditions de commande, distingue règle globale et règle par catégorie ;
teste sous le seuil, au seuil et la disparition complète de l’avertissement. Un
message négatif dont seul le compteur change ne reproduit pas sa disparition.

La recette native `recipe` et les tests par rôle sont complémentaires. Réutilise les
exemples du contrat et les références fictives de `nativeCartRecipe`. Ses gestes
fixes exigent des quantités fictives compatibles ; vérifie les véritables contraintes
non unitaires dans les tests propres au format du fournisseur. Dans
`recipe.programReads`, distingue transport HTTP et rendu et conserve les formulaires
nécessaires. Ne remplace pas un panier HTTP dynamique par une réponse statique pour
faire passer les gestes.

Avec `invoiceLayout`, `recipe.invoiceTexts` contient un à trois textes de facture
fictifs : émetteur, numéro, références, désignations et montants inventés, mais
libellés, ordre des colonnes et forme des lignes identiques à l’original. Inclue
une ligne d’unité facturée ou une référence de commande lorsque le format en
imprime. Chaque texte doit être lu en entier, totaux compris. Sur Odoo aussi, ces
textes éprouvent la disposition déclarée ; la recette fixe du protocole lit son
propre PDF avec la disposition standard.

## Livrable et reprise

Le livrable est le reçu natif de recette réussie pour l’empreinte courante, avec tous
les rôles livrés testés. Il ne prouve ni connexion réelle, ni couverture réelle, ni
affichage d’une photo.

À l’échec, lis le diagnostic de phase, rôle, route ou champ, corrige sa cause et
relance la recette concernée. Ne répète pas un appel identique sans correction ou
nouvelle preuve. Un manifeste modifié doit être retesté. Après succès, charge
`consulter_contrat_connecteur({etape:"recette-portail"})`.
