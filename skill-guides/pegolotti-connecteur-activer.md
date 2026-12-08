---
name: pegolotti-connecteur-activer
description: >-
  Activer le lecteur intégré ou livrer le manifeste testé d’une tâche native
  Pegolotti, puis vérifier son premier import effectif, sans soumission à un Store.
---

# Livrer, activer et vérifier l’import

## Lecteur intégré Easy CMD

Lorsque l’observation native identifie `catalogueProtocol: "easycmd"`, vérifie un
relevé d’articles dans une sous-famille observée et consulte les commandes en attente,
les commandes validées et les factures avec `observer_portail_fournisseur`. Si une
famille contient des sous-familles, lis leurs articles plutôt que demander ceux du
parent. Le lecteur natif prend en charge les POST de consultation du protocole.

Charge la mission `panier` et appelle `observer_portail_fournisseur({commande:true})`.
ADE doit qualifier le formulaire « nouvelle commande », ses routes de scripts,
le brouillon modifiable et l’action finale distincte. Sans cette preuve, poursuis
la découverte ou la correction : ne conclus pas à un fournisseur complet.

Appelle `observer_portail_fournisseur({activer:"easycmd"})` pendant que la tâche est
encore en cours, avant `worker_done`. ADE produit et vérifie le manifeste V4 intégré ;
ce parcours ne demande pas de livraison JSON V1/V2 ni de fixtures de scripts
fournisseur. Avant toute activation, ADE effectue la sonde panier réelle et exige
la restauration complète, y compris la suppression de son seul brouillon créé
si l’état initial était vide. Le reçu doit porter `orderEntry:"editable-draft"`
et `orderDraft.cart.restored:true` ; aucune fixture ne remplace cette preuve.
« Vérifier et compléter » applique les mêmes contrôles pour mettre à jour une
livraison V4 existante dans son périmètre natif, sans effacer ses données importées.
Son reçu d’activation constitue la livraison. Appelle ensuite
`worker_done`, puis vérifie l’import et les produits persistés avec `suivi:true`
comme décrit ci-dessous. Le portail de commande ne prouve pas un panier modifiable
dans ADE ; conserve les capacités et les limites effectivement observées.

## Manifestes JSON V1/V2 : prérequis

Lis `consulter_contrat_connecteur({etape:"activer"})`. Les recettes requises doivent
être réussies sur l’empreinte courante et le compte doit être inchangé. Pour un
panier déclaré, sa restauration complète doit être confirmée. Les gardes natives
d’ADE décident de l’admission ; une étape annoncée dans un compte rendu ne remplace
pas son reçu.

## Manifestes JSON V1/V2 : livraison native

Appelle `livrer_manifeste_connecteur` avec exactement le JSON testé. ADE conserve la
livraison immuable par son empreinte et contrôle son rattachement à cette tâche.
En cas de rejet, corrige la cause signalée, reprends la première recette invalidée
et soumets la nouvelle empreinte. Ne réessaie pas une livraison identique après un
rejet inchangé.

Après acceptation, appelle `worker_done` avec son `outcome` et son `report` pour
clôturer la livraison et permettre les contrôles d’activation. Continue ensuite la
mission avec `observer_portail_fournisseur({suivi:true})` pour lire le suivi :
`worker_done` ne prouve ni l’activation ni l’import terminé. Aucun fichier de
connecteur, commit Git ni commande CLI n’est nécessaire. Les limites de l’édition
restent applicables, notamment l’interdiction des programmes fournisseur dans Lite.

## Résultat à annoncer et reprise

Distingue dans le rapport les capacités vérifiées, les impossibilités établies et
les inconnues. Mentionne les contrôles effectivement reçus et toute couverture
partielle, sans annoncer un import depuis un résultat de fixture.

Consulte le suivi tant que l’activation ou l’import sont en cours, en espaçant les
lectures. `success:true` confirme seulement la lecture du suivi. Vérifie
`activation.status` égal à `activated`, puis `import.status` égal à `complete`.
Le bilan conserve aussi l’état du catalogue et les nombres de commandes, de
commandes détaillées et de factures effectivement connus. Des compteurs seuls ou
un catalogue terminé ne prouvent pas la fin des autres collectes. Un état absent
ou partiel reste explicite, sans nombre extrapolé depuis les fixtures.

Relis les produits persistés avec
`observer_portail_fournisseur({suivi:true,rechercheLocale:"nom ou référence observé"})`.
`catalogueLocal` est une lecture du profil ADE de cette tâche ; contrôle sa source
`local-import`, son fournisseur et son origine. La réponse est bornée à dix produits :
ce n’est pas tout le catalogue. Lis `import.status` et `catalogueLocal.state.status` ;
un import en cours ou partiel peut mêler des données anciennes et nouvelles.
Attends leur état complet, puis compare les champs exacts aux sources avec la
mission `commerce`, avant de terminer le plan. Pour cette validation locale,
n’utilise pas de connecteur SaaS, de pilotage d’interface (CUA) ni d’accès SQLite
direct. La lecture native réutilise le périmètre et les autorisations de la tâche.

Si cette comparaison révèle un défaut corrigeable du lecteur, appelle
`observer_portail_fournisseur({suivi:true,rechercheLocale:"référence observée",signalerLectureLocale:"champ affiché sur la source mais absent ou mal interprété dans l’import"})`.
ADE relit les données et rattache sa preuve native à une réparation du même
connecteur ; passe le relais à la tâche `correction` retournée, sans relancer
une nouvelle demande fournisseur ni annoncer son import comme déjà corrigé.
Si `correction.cancelled:true`, respecte cette annulation : ne renouvelle pas
automatiquement le signalement. Une tâche déjà terminée en attente d’activation
ne demande pas non plus de créer une autre correction du même import.
Le signalement exige ton propre import complet
et courant, de source `local-import`. Une lecture `local-before-repair` sert au
diagnostic du connecteur à remplacer, sans autoriser ce signalement. Une donnée
réellement absente, une unité inconnue ou des textes fournisseur contradictoires
correctement conservés ne sont pas un défaut d’extraction : garde leurs avertissements
et ne déclenche pas une boucle de réparations pour les faire disparaître.

Vérifie aussi le reçu courant des promotions avec la mission `promotions` et les
champs commerciaux avec la mission `commerce`. Une portée partielle dont la cause
peut encore être corrigée garde une action dans le plan ; elle ne termine pas la
mission par une simple réserve. Préserve les données existantes pendant la reprise.

Actualise le même plan avec `update_plan` ou `mettre_a_jour_plan_connecteur` après
ces résultats natifs. Termine les étapes d’activation
et d’import seulement lorsque leurs preuves sont confirmées, puis rends le bilan
final de la mission. Si le suivi ou une collecte échoue, conserve le diagnostic et
le périmètre exacts pour la reprise native ; ne masque pas un refus d’autorité et ne
relivre pas un candidat uniquement pour obtenir un nouveau suivi. Une correction
encore possible se poursuit avec les outils admis, sans refaire la connexion ni
remplacer les données existantes par défaut.

Cette livraison concerne le connecteur du profil ; elle ne publie aucune application
ni extension sur un Store.
