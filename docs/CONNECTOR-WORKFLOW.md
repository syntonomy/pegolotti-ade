# Création native d’un connecteur fournisseur

Le suivi de la fiche fournisseur est dérivé d’un registre natif durable. La prose
du worker n’est jamais une preuve de réussite. Le registre conserve le brouillon
et les fixtures dans la base des connecteurs du profil, avec révision CAS et
propriétaire exact : tâche, origine, tentative, session et fence.

## Ordre et preuves

| Étape           | Prérequis                                  | Preuve qui autorise la suite                                                                         |
| --------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Découvrir       | Fournisseur et destination fixés           | Sources privées observées ou indisponibilité native prouvée pour chaque rôle déclaré                 |
| Construire      | Découverte globale et propre à chaque rôle | Manifeste conforme, routes et lecteurs natifs ou programmes déterministes, fixtures sauvegardées     |
| Recette fictive | Brouillon conforme et découverte vérifiée  | Fixtures de chaque programme, puis recette intégrée sans réseau fournisseur                          |
| Recette portail | Recette fictive du même manifeste          | Lectures authentifiées, pagination, compte stable et sonde panier bornée avec restauration confirmée |
| Activer         | Preuves portail de cette tentative         | Livraison immuable, clôture réussie du worker et reçu natif d’activation                             |
| Importer        | Activation confirmée                       | État natif du catalogue complet et fin des premières collectes du fournisseur                        |

Chaque lecteur affiche aussi ses propres preuves : compte, produits/prix,
promotions, commandes, factures, panier, écritures réversibles et conditions de
commande. Une capacité indisponible exige une observation native ; une recherche
incomplète reste inconnue. Les commandes restent exploitables sans PDF disponible.

La découverte globale agrège tous les rôles du connecteur, pas seulement le compte
et le catalogue. Une lecture privée authentifiée ne rattache que sa route exacte
aux lecteurs déclarés : catalogue, commandes, factures, offre ou panier. La source
panier effectivement observée fournit aussi le point d’entrée natif des
modifications et des conditions. Ce rattachement prouve une source de travail,
jamais une écriture, l’exhaustivité, un minimum ou un pas de commande. Ces valeurs
et comportements restent à établir par les scripts puis les recettes natives.

Chaque étape d’un rôle dépend de sa propre étape précédente et du prérequis
global. Un brouillon sauvegardé ne rend donc pas sa préparation verte si la source
reste inconnue. L’identification du panier ne demande aucune mutation préalable :
les sondes réversibles arrivent après la recette fictive, ce qui évite une
dépendance circulaire pour les règles visibles seulement sous un seuil.

Un prérequis manquant verrouille l’étape suivante. Une erreur de schéma appartient
à la construction ; une fixture échouée appartient à la recette fictive. Aucune
erreur de ces étapes ne devient un test portail échoué. Les changements de script
invalident les preuves concernées ; un changement de tentative invalide les preuves
portail et d’activation, en conservant le travail préparé.

La sonde panier réutilise le catalogue complet de la même recette après une
nouvelle vérification du compte. Cette transmission reste locale à l’appel,
liée au profil, au manifeste, à l’autorité et à la durée de validité initiale.
Un échec de sélection conserve un diagnostic fermé et des compteurs bornés dans
le brouillon ; une nouvelle tentative peut ainsi corriger les preuves de quantité
manquantes sans perdre la cause ni interpréter une lecture comme un test réussi.

À chaque lecture du registre, les anciens suivis sont normalisés selon ces mêmes
dépendances, sans réécriture automatique. Les verts incohérents deviennent
verrouillés et les diagnostics antérieurs restent dans l’historique ; les
brouillons, fixtures et empreintes sont conservés. Une observation manquante
complétée peut rétablir les preuves fictives du même script. Les preuves privées
restent liées à leur propriétaire natif et ne sont jamais promues par ce calcul.

## Skills exécutables

Les cinq guides `pegolotti-connecteur-*` sont intégrés dans le bundle de skills.
Le worker les charge avec `consulter_contrat_connecteur({etape})`, sans accès shell
ni chemin privé. `brouillon:true` retrouve le manifeste et les tests conservés.
La phase d’import appartient au moteur métier, elle ne demande pas un script agent
supplémentaire.

La découverte établit les routes, les formats et les règles de pagination sur des
échantillons. Le lecteur déterministe réalise ensuite le parcours complet ; le
worker ne doit pas relever manuellement chaque produit avant de construire.

## Reprise automatique

Un suiveur du profil examine les changements d’orchestration et les workers au
repos. Il ne considère que la dernière demande de création de chaque origine.
Une demande annulée ou déjà activée, un worker occupé, un propriétaire distant ou
non prouvé et une validation encore en cours excluent toute relance.

Le registre réserve chaque reprise avant son envoi. Un worker disponible reçoit
la prochaine étape ; un worker clôturé en échec est relancé par le cycle natif de
la même demande. La reprise conserve le brouillon et le diagnostic. Les anciens
brouillons sont récupérés uniquement dans le journal natif du worker propriétaire.
Le mode natif enregistré du coordinateur identifie le contrat de connexion actuel.
Une reconnexion ne reclasse pas ce worker selon un marqueur textuel EasyCMD et ne
l’arrête pas pour le remplacer.

Le budget persistant est de huit reprises, dont trois pour le même diagnostic et
le même brouillon. Une connexion humaine, une autorisation révoquée ou une
restauration panier incertaine exige une intervention explicite. L’épuisement du
budget affiche le besoin d’un contrôle du moteur ; il ne fabrique pas une réussite.
Le bouton « Relancer » ouvre une nouvelle série de reprises après vérification
native du même agent au repos. Il conserve le brouillon et les blocages de connexion
ou de restauration ; un agent occupé ne reçoit pas une seconde relance.

Les limites de réseau, d’autorité et d’écriture restent celles du broker natif.
Aucune commande finale ni aucun paiement n’est transmis par ces tests. Ce registre
concerne la création native ; les réparations des connecteurs déjà activés gardent
leurs contrôles et leur cycle d’incidents existants.
