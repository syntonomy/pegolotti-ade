---
name: pegolotti-connecteur-activer
description: >-
  Livrer le manifeste testé d’une tâche native Pegolotti puis distinguer sa livraison,
  son activation et son premier import effectif. Utiliser après les recettes fictive
  et réelle, sans soumission à un Store.
---

# Livrer, activer et vérifier l’import

## Prérequis

Lis `consulter_contrat_connecteur({etape:"activer"})`. Les recettes requises doivent
être réussies sur l’empreinte courante et le compte doit être inchangé. Pour un
panier déclaré, sa restauration complète doit être confirmée. Les gardes natives
d’ADE décident de l’admission ; une étape annoncée dans un compte rendu ne remplace
pas son reçu.

## Livraison native

Appelle `livrer_manifeste_connecteur` avec exactement le JSON testé. ADE conserve la
livraison immuable par son empreinte et contrôle son rattachement à cette tâche.
En cas de rejet, corrige la cause signalée, reprends la première recette invalidée
et soumets la nouvelle empreinte. Ne réessaie pas une livraison identique après un
rejet inchangé.

Après acceptation, termine avec `worker_done`, son `outcome` et son `report`. Aucun
fichier de connecteur, commit Git ni commande CLI n’est nécessaire. Une livraison
acceptée ne signifie pas encore que le fournisseur est activé : ADE attend une
clôture réussie de la tâche et ses contrôles d’activation. Les limites de l’édition
restent applicables, notamment l’interdiction des programmes fournisseur dans Lite.

## Résultat à annoncer et reprise

Distingue dans le rapport les capacités vérifiées, les impossibilités établies et
les inconnues. Mentionne les contrôles effectivement reçus et toute couverture
partielle, sans annoncer un import depuis un résultat de fixture.

L’application contrôle ensuite l’activation et le relevé initial. Annonce leurs
résultats seulement à partir de leurs états et bilans réellement publiés : produits,
prix, commandes détaillées, factures et limites. Si le relevé est encore en cours,
conserve cet état ; n’invente pas de nombres à partir de la recette. Un incident
d’import doit conserver son diagnostic et son périmètre pour une réparation native,
sans refaire la connexion ou remplacer les données existantes par défaut.

Cette livraison concerne le connecteur du profil ; elle ne publie aucune application
ni extension sur un Store.
