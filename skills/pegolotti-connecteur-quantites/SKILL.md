---
name: pegolotti-connecteur-quantites
description: >-
  Examiner les règles de quantité d’un portail fournisseur Pegolotti et adapter
  ses lecteurs : minimum produit, pas, lots et conditions globales. Utiliser pendant
  la découverte, la construction ou la correction d’un test panier.
---

# Examiner les quantités commandables

Cette mission complète l’étape en cours. Charge-la avec
`consulter_contrat_connecteur({mission:"quantites"})` et conserve la même demande,
le même compte et les outils natifs. Le principal peut déléguer l’analyse des
formats et scripts déjà lus ; il conserve les observations et les tests ADE.

## Examiner les sources

1. **Fiche et variante exacte.** Lis la fiche par son adresse avec
   `observer_portail_fournisseur({chemin:"/…"})`. Repère l’unité vendue, la variante,
   le formulaire d’ajout, le champ quantité, ses attributs `min`, `step`, `max`, les
   attributs de données et les textes de conditionnement. Examine aussi les données
   produit intégrées au HTML ou au JSON, notamment celles de la variante sélectionnée.
   Un contenu de colis, un stock ou une quantité affichée au chargement ne définit
   pas à lui seul la quantité minimale commandable.
2. **Contrôles du panier.** Lis le panier authentifié et les contrôles de quantité
   de ses lignes : attributs, boutons plus/moins, messages et contraintes propres à
   chaque référence. Pour une page JavaScript, lis la page chargée et ses échanges
   réseau avec `pageRendue`. Compare les sources fiche et panier ; une valeur générique du
   thème peut être remplacée par une règle de produit ou de variante.
3. **API et scripts.** Examine les réponses réseau de `pageRendue` et les scripts
   du site avec `script` (tranches avec `scriptOffset`, recherche avec `recherche`). Recherche les champs de minimum, de pas et
   de multiples ainsi que la logique des boutons et de validation, par exemple
   `minimal_quantity`, `minimum_quantity`, `quantity_wanted`, `step` ou `multiple`.
   Appuie-toi sur les chemins et paramètres que le site emploie réellement. Une règle de
   thème ne vaut pour la référence que si le parcours l’applique effectivement.
4. **Règles et refus du serveur.** Lis les conditions globales ou par catégorie et
   les refus déjà renvoyés par le portail ou la sonde native. Relie chaque règle à
   sa portée et à son unité. Une réponse de serveur qui impose un multiple prime
   sur une simple valeur initiale du formulaire. N’envoie pas d’écriture libre ou
   de commande pour chercher un refus : les essais réels restent ceux de
   `tester_manifeste_connecteur({etape:"portail",panierReel:true,…})`.

Pour chaque source, conserve le chemin, le champ ou la logique lus et leur portée,
sans copier de données de compte ni de jetons. Une source inaccessible reste
signalée comme telle ; elle ne devient ni une règle inventée ni une preuve
d’absence de règle.

## Décider du comportement

Sépare minimum et pas. Un minimum de cinq avec un pas de un autorise cinq puis six ;
le même minimum avec une règle de multiples de cinq autorise cinq puis dix.
Ne déduis pas le pas du minimum, de la quantité initiale, du contenu du colis ou de
quelques valeurs rencontrées. Projette seulement les valeurs explicitement lues ou
établies par la règle applicable dans `minQuantity` et `quantityStep`.

Si cet examen ne révèle aucune règle spéciale, poursuis avec les quantités
unitaires usuelles : minimum effectif de un et incrément de un. L’absence de
métadonnées minimum/pas ne bloque pas le connecteur ni la sonde réversible. Laisse
les champs observés absents ou inconnus ; n’y écris pas de constantes pour prétendre
que le fournisseur les a publiées. Les valeurs unitaires servent au fonctionnement
normal, pas à fabriquer une preuve de contrainte observée.

Si une règle spéciale apparaît ensuite dans un refus réel, adapte le lecteur et
reprends les recettes sur le candidat corrigé. Ne remplace pas une règle connue par
les valeurs unitaires pour contourner ce refus. Conserve séparément les minimums
de commande globaux ou par catégorie ; ils ne changent pas automatiquement le pas
d’un produit.

## Vérifier et poursuivre

Prépare des fixtures fictives pour les formats applicables : minimum et pas
distincts, règle de multiples, variante avec une règle différente et métadonnées
absentes. Le cas absent doit conserver les champs inconnus tout en permettant les
quantités unitaires usuelles. Une fixture ne prouve aucune règle du compte réel.

Fais valider les scripts puis la sonde réelle par les outils natifs, avec contrôle
des autres lignes et restauration du panier. Un refus précis se corrige ; une
restauration incertaine garde son blocage natif. Un ancien diagnostic
`quantity-constraints-unverified` ne justifie pas à lui seul un blocage : reprends
la procédure puis le test avec le comportement unitaire si aucune règle spéciale
n’est trouvée. `no-eligible-reference` concerne la possibilité d’un changement
réversible depuis le panier initial, pas la seule absence de minimum ou de pas.

Mets à jour la checklist existante avec les sources examinées, les règles établies
et les limites restantes. Reprends ensuite l’étape native indiquée par le contrat ;
cette mission n’ajoute aucune étape de workflow.
