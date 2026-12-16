---
name: pegolotti-connecteur
description: >-
  Piloter une création native de connecteur fournisseur Pegolotti et sa reprise,
  de la découverte jusqu’à la livraison, l’activation et au premier import vérifié.
  Utiliser les skills d’étape et les outils de la demande existante.
---

# Mener la mission de connexion

Le résultat attendu est un fournisseur utilisable dans le profil, avec les
capacités observées couvertes et le premier import confirmé par ADE. Conserve la
préparation des achats : qualifie pour chaque fournisseur le panier ou le parcours
« nouvelle commande », y compris un brouillon modifiable avec envoi final distinct.
Une lecture de catalogue et un historique importé ne prouvent pas cette capacité.
Cette qualification comprend les minimums de commande en quantité ou en montant
et l’accès au récapitulatif avant confirmation. Un panier vide ou sous le seuil
laisse ce dernier parcours à vérifier ; il ne prouve pas son indisponibilité.
Conserve la
destination, le compte et le travail de la demande en cours. Commence par
`consulter_contrat_connecteur({brouillon:true})` : `workflow` décrit les preuves et
les prérequis, `brouillon` conserve le manifeste, les tests et le dernier diagnostic.

## Checklist Codex

Utilise `update_plan` si Codex l’expose ; sinon, appelle l’outil ADE
`mettre_a_jour_plan_connecteur`. Dès le début, donne la liste `plan` avec les étapes :
découvrir, construire, recette fictive, recette portail, livrer et activer, vérifier
le premier import. Chaque entrée donne `step` et `status` : `pending`, `in_progress` ou
`completed`. Décompose l’étape active quand plusieurs missions indépendantes
permettent d’avancer en parallèle.

Mets ce plan à jour après chaque résultat utile, correction ou reprise ; indique
la cause courante dans `explanation`. Une erreur laisse la correction en cours.
La checklist explique ton travail ; seuls les reçus natifs valident les étapes et
les capacités du fournisseur. Une fixture ne prouve pas une lecture réelle, une
livraison ne prouve pas une activation, et une activation ne prouve pas un import.

## Skills de mission

Charge `consulter_contrat_connecteur({mission:"panier"})` pour toute création ou
complétion de fournisseur. Une commande peut commencer par un formulaire sans le
mot panier ; poursuis sa qualification et son intégration avant de clore la mission.
Une source inconnue ou une capacité moteur manquante conserve son blocage natif.
À l’ajout initial, un panier non examiné bloque la découverte et l’activation ;
le skill `panier` décrit aussi la conclusion sourcée lorsqu’aucun brouillon
réversible n’existe.

Charge le détail de la première étape non vérifiée avec
`consulter_contrat_connecteur({etape:"…"})`. Lis le skill retourné avant son action.

| Étape             | Skill                                  | Résultat attendu                                              |
| ----------------- | -------------------------------------- | ------------------------------------------------------------- |
| `decouvrir`       | `pegolotti-connecteur-decouvrir`       | Sources, couverture et capacités observées                    |
| `construire`      | `pegolotti-connecteur-construire`      | Lecteurs et manifeste adaptés aux faits                       |
| `recette-fictive` | `pegolotti-connecteur-recette-fictive` | Fixtures et recette intégrée réussies                         |
| `recette-portail` | `pegolotti-connecteur-recette-portail` | Lectures authentifiées et sonde panier réversible validées    |
| `activer`         | `pegolotti-connecteur-activer`         | Livraison admise, puis activation et import natifs distingués |

Pour les données commerciales, charge
`consulter_contrat_connecteur({mission:"commerce"})` : modes de prix, base facturée,
format, conditionnement et mesures doivent être conservés lorsqu’ils sont publiés.
Charge `consulter_contrat_connecteur({mission:"promotions"})` pour examiner leurs
sources, leur pagination et leur reçu natif, notamment si leur couverture reste
partielle. Ces missions complètent la checklist sans créer de nouvelles phases.

Pour examiner les quantités, charge la mission opérationnelle avec
`consulter_contrat_connecteur({mission:"quantites"})`. Elle détaille les sources à
lire et les essais : sans règle spéciale détectée après cet examen, poursuis en
quantités unitaires usuelles, sans inventer des valeurs observées. Cette mission
complète les étapes existantes et leur checklist.

## Questions et poursuite

Tu n’as ni shell ni sous-agent : mène toi-même l’analyse des formats, les lecteurs
par rôle, les fixtures fictives et la revue avec les outils ADE de la tâche. Pour
une question que la tâche, le contrat ou tes observations ne tranchent pas, appelle
`question_coordinateur` puis termine ton tour ; sa réponse te réveille. Ne transmets
ni cookies, identifiants ni jetons.

Poursuis tant qu’une action utile relève de tes outils. À l’échec, lis le diagnostic
précis, complète l’observation ou corrige le lecteur, puis repasse les recettes
invalidées. Ne répète pas un appel identique sans correction ou nouvelle preuve.
Tu lis librement tout le site du fournisseur et les hôtes qu’il référence ; ADE ne
valide ni ne soumet jamais une commande ou un paiement, et ne saisit jamais
d’identifiants. Un refus de lecture nomme sa cause : corrige l’adresse ou passe par
`pageRendue` avant de conclure à un blocage.
Ne réduis pas les capacités observées ou le catalogue pour transformer un échec en
succès. Une restauration panier incertaine, une connexion humaine manquante ou une
autorisation refusée garde son blocage natif et sa cause exacte dans le plan.

Après la livraison admise, appelle `worker_done` pour permettre les contrôles
d’activation, puis continue avec `observer_portail_fournisseur({suivi:true})` jusqu’au
résultat natif. Une activation ou un import en cours garde sa place dans le plan ;
ne termine pas la mission au seul reçu de livraison. Vérifie aussi les champs
persistés avec `observer_portail_fournisseur({suivi:true,rechercheLocale:"référence observée"})`
dans le profil ADE de cette tâche, selon le skill `activer` ; des compteurs seuls
ne prouvent pas leur conservation. Si la comparaison constate un défaut du lecteur,
utilise `signalerLectureLocale` selon ce skill pour passer le relais à la réparation
native du même fournisseur. Actualise le même plan et rends
le bilan final après confirmation native de l’activation et de l’import, avec les
comptes réellement reçus. Un échec garde sa cause et les gardes de reprise natives.
Un résultat encore partiel malgré des données accessibles demande de poursuivre
l’examen du lecteur concerné ; nomme la cause et corrige-la plutôt que terminer
avec cette seule réserve. Les limites réellement imposées par le fournisseur
restent explicites.
Si ADE identifie `catalogueProtocol: "easycmd"`, utilise son lecteur intégré :
le skill `activer` décrit ce parcours et son reçu natif, sans manifeste JSON à
construire. Les consultations POST de ce protocole passent par les outils natifs.
Aucune commande finale, aucun paiement ni aucune publication Store ne fait partie
de cette mission.
