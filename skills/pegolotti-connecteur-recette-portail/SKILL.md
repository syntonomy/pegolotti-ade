---
name: pegolotti-connecteur-recette-portail
description: >-
  Vérifier un connecteur natif Pegolotti sur sa session fournisseur authentifiée,
  après sa recette fictive, avec lectures réelles et sonde panier réversible native
  lorsqu’un panier est déclaré. Ne transmet aucune commande ni aucun paiement.
---

# Recette sur le portail authentifié

## Prérequis

Lis `consulter_contrat_connecteur({etape:"recette-portail"})`. La recette fictive doit
avoir réussi pour le même manifeste et la tentative courante. La session du
fournisseur doit être ouverte : ADE la confirme, ou te la confie avec
`session=unverified` et tu la vérifies sur une page de compte. Ne déplace pas la
destination ni le compte pour contourner un échec.

Après un redémarrage, appelle `observer_portail_fournisseur({connexion:true})` pour
revérifier la session persistante. `ready` ou `closed` ne signifient pas que
l’utilisateur doit se reconnecter ; attends seulement un retour natif
`awaiting-login` ou une autorisation manquante. Si une page redemande des
identifiants, appelle `connexion:{page:"…"}` une fois, puis termine avec
`portal-user-action-required`, la page et la raison exactes si le site les redemande
encore. Si une ancienne route n’est plus
dans les liens observés de la session, relis l’accueil puis ses catégories parentes
avec les outils natifs pour retrouver le lien avant de l’observer.

## Vérification

Appelle `tester_manifeste_connecteur` avec `etape:"portail"` et le même `manifeste`.
Ajoute `panierReel:true` si le manifeste déclare un panier. Cet outil natif est la
seule voie de test autorisée à le modifier : il borne les gestes, conserve le panier
initial et vérifie sa restauration complète. Son journal natif conserve la baseline
et l’intention avant chaque écriture pour reprendre une restauration interrompue.
Hors de cette sonde, les outils d’observation restent en lecture. Aucune commande
finale ni aucun paiement ne doit être transmis.

Une recette panier réelle restaurée reste valable 7 jours pour le même portail,
le même manifeste et le même compte, y compris après un redémarrage ou une nouvelle
session. Si le suivi montre encore `recette-portail` vérifiée, livre sans relancer
`panierReel:true`. Après une coupure, ADE retire lui-même la seule ligne ajoutée
par sa sonde ; il n’ajoute ni ne modifie aucune autre ligne.

Lis le rapport réel par capacité et sa couverture. Distingue un échantillon de
documents du relevé exhaustif ; un nombre de commandes listées ne prouve pas la
lecture de tous leurs détails. Une URL de photo ou une fixture ne prouve pas son
chargement natif. Une liste sans promotions n’en prouve l’absence que pour la
couverture effectivement consultée. Compare les capacités observées et celles du
manifeste sans dégrader les premières pour terminer.

Relis des fiches représentatives avec les missions `commerce` et `promotions`.
Compare les données importées à leurs sources : tarifs par mode, unité facturée,
format, conditionnement et marqueurs promotionnels. Un prix publié perdu par le
lecteur se corrige ; il ne devient pas un champ facultatif absent du fournisseur.

Pour le panier, contrôle le reçu des opérations, les conditions découvertes et
`restored:true`. La restauration doit retrouver exactement toutes les lignes et
quantités initiales, y compris celles qui ne participent pas au test, et l’absence
de brouillon si tel était l’état initial.

La sonde native essaie les seuils en quantité et en montant atteignables dans son
budget, avec leur portée et la base HT/TTC établies. Elle vérifie l’état admissible,
puis la lecture du récapitulatif avant confirmation, sans transmettre de commande
ni de paiement. Lis les preuves et diagnostics retournés par l’outil : disparition
du blocage, accès au récapitulatif et restauration sont des résultats distincts.
Dans `liveCart.checkout`, `reviewObserved:true` indique un lien trouvé ; seul
`reviewVerified:true` atteste la lecture authentifiée du récapitulatif, avec
`finalNotCommitted:true`. Un lien observé seul laisse la vérification à poursuivre.
Utilise la route réellement observée dans cette preuve pour compléter le candidat,
puis repasse les recettes invalidées par sa modification. Quand le portail présente
le récapitulatif et le paiement sur la page du panier elle-même, sans autre route,
déclare cette page du panier dans `reviewPath` et relance la sonde pour la lire.

Un panier vide ou sous le seuil ne prouve pas l’indisponibilité du checkout. Un
seuil hors budget, une portée inconnue ou un récapitulatif encore bloqué restent
non vérifiés, avec leur cause ; n’augmente pas librement les mutations et ne déclare
pas `checkout.state:"unavailable"` pour terminer. Cette indisponibilité demande une
limitation réellement établie par l’examen des parcours. Une restauration réussie
ne suffit pas à valider un accès au récapitulatif qui n’a pas été lu.

Quand la sonde restaure le panier sans l’avoir rendu admissible, par exemple avec
`minimum-quantity-not-tested`, déclare `checkout.state:"unverified"` avec le seuil
en cause dans `reason`. Ce récapitulatif non vérifié n’empêche pas d’activer le
catalogue et les commandes : la personne ouvre le panier du portail pour finir.
Si le panier devient admissible, reporte la route observée à la place.

## Livrable et reprise

Le livrable est un reçu de lectures réelles et, pour le panier déclaré, de sonde
réussie avec restauration confirmée, liés au manifeste et au compte courants.

En cas d’échec, distingue le diagnostic initial et celui d’une éventuelle
restauration. `nativeCartRecoveryPending:true` signifie que la reprise native garde
le contrôle : observe son suivi et laisse-la agir, sans lancer de nouvelle écriture
ni demander prématurément une intervention utilisateur. Attends son résultat avant
de reprendre la recette. `nativeCartRecoveryNeedsUser:true`, un ancien échec sans
baseline conservée ou un changement externe empêchant la restauration demandent
une vérification utilisateur : le propriétaire la confirme lui-même depuis la
fiche de la demande ; ne promets pas une restauration d’un état initial
inconnu. Tant que la restauration n’est pas confirmée, arrête les nouveaux essais
et signale l’état natif sans réécrire librement le panier. Sinon, corrige le rôle
diagnostiqué, repasse sa recette fictive puis réelle sur la nouvelle empreinte.
Pour un `program-execution-failed`, utilise la position source renvoyée avec la
route. Une catégorie vide ou un format particulier demande une observation et
une fixture correspondante, puis une correction du programme. N’abandonne pas
une correction de lecteur au seul motif que la première recette réelle a échoué.
Pour `live-read-budget-exceeded`, relis l’étape, la dernière route et le temps du
diagnostic natif. Examine les lectures répétées et utilise les lots HTTP du SDK
pour les fiches indépendantes. Repasse les fixtures du lecteur optimisé, notamment
le rattachement des tarifs et conditionnements aux références. La recette doit
toujours couvrir les mêmes catégories, pages, variantes et données ; diminuer le
périmètre ou déclarer un échantillon complet ne corrige pas ce dépassement.
Un simple `restored:true` n’efface pas l’échec du candidat. Après succès, charge
`consulter_contrat_connecteur({etape:"activer"})`.

Pour un ancien `quantity-constraints-unverified`, charge
`consulter_contrat_connecteur({mission:"quantites"})`. Après examen des sources, si
aucune règle spéciale n’est détectée, poursuis la sonde en quantités unitaires
usuelles sans inventer de métadonnées observées. L’absence de minimum ou de pas ne
bloque pas à elle seule le connecteur. `no-eligible-reference` signale qu’aucune
référence lue ne convient au changement réversible depuis le panier initial.
`portal-context-missing` demande de revérifier la session native. Ces diagnostics
n’autorisent aucune écriture en dehors de la sonde.
