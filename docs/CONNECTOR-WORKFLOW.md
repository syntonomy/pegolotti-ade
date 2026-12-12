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
le brouillon. Une contrainte de quantité détectée est respectée ; en son absence,
la sonde utilise les quantités unitaires usuelles sans inventer de métadonnée
observée. Des champs minimum ou pas absents ne bloquent pas le connecteur.

À chaque lecture du registre, les anciens suivis sont normalisés selon ces mêmes
dépendances, sans réécriture automatique. Les verts incohérents deviennent
verrouillés et les diagnostics antérieurs restent dans l’historique ; les
brouillons, fixtures et empreintes sont conservés. Une observation manquante
complétée peut rétablir les preuves fictives du même script. Les preuves privées
restent liées à leur propriétaire natif et ne sont jamais promues par ce calcul.

## Skills exécutables

Le skill principal `pegolotti-connecteur` porte la mission et route vers les cinq
guides d’étape. Ils sont intégrés dans le bundle de skills. Le worker charge le
principal avec `consulter_contrat_connecteur({brouillon:true})`, puis le détail avec
`{etape}`, sans accès shell ni chemin privé. Le brouillon conserve le manifeste et
les tests.
La phase d’import appartient au moteur métier, elle ne demande pas un script agent
supplémentaire.

Le principal tient sa checklist avec `update_plan` lorsqu’il est exposé, sinon
avec `mettre_a_jour_plan_connecteur`. Ces outils utilisent le même format de plan
et le journal natif, sans second stockage. La fiche fournisseur
projette ce plan depuis son journal natif, sans remplacer les preuves du moteur.
Les plans des sous-agents ne remplacent pas celui du principal. Celui-ci peut
déléguer les analyses et propositions de lecteurs indépendantes aux sous-agents
natifs Codex avec le contrat et les faits nécessaires. Il intègre leurs résultats
et garde les appels ADE, les recettes et la livraison du candidat unique.
Le guide opérationnel `pegolotti-connecteur-quantites` est accessible avec
`consulter_contrat_connecteur({mission:"quantites"})`. Il décrit l’examen des
contrôles et règles de quantité ; il peut évoluer sans ajouter d’étape native.

Les missions `commerce` et `promotions` utilisent le même mécanisme. La première
guide les lecteurs propres à chaque fournisseur pour les prix par mode, la base
facturée, le format, le conditionnement et les caractéristiques. La seconde
guide l’examen des sélections promotionnelles et leur couverture. Ces missions
complètent les étapes et la checklist existantes ; elles ne créent pas un autre
ordonnanceur.

## Données commerciales et couverture

Le contrat conserve séparément `format`, `packaging`, `unit`, les caractéristiques
`attributes` et les identités de variantes. Les mesures normalisées proviennent
des attributs explicitement observés ; leurs conflits conservent leurs sources.
Un format « 12 kg » et « 5 sachets de 2 kg » restent deux indications brutes. Le
contrôle peut calculer dix kilogrammes depuis le contenu explicitement annoncé
et signaler l’écart, sans corriger la saisie du fournisseur. Un format unitaire
d’un litre et un pack de six briques d’un litre sont cohérents. Les calculs de prix
rapportés distinguent aussi un poids d’un prix au kilogramme et tiennent compte
du mode, de la base fiscale et de l’arrondi.

Un avertissement de cohérence est conservé avec ses sources et son calcul. Il
reste visible sur la référence et dans le bilan du catalogue ; la référence reste
commandable. Seule une conversion automatique insuffisamment établie est écartée.
Une preuve documentaire ultérieure ne remplace pas silencieusement le portail.

`prices` conserve les tarifs observés par mode `delivery`/`pickup`, leurs unités,
bases fiscales et provenance. `amountCents` reste le prix courant établi, avec son
mode et sa base lorsqu’ils sont connus. Le prix le moins élevé n’est pas choisi
automatiquement. `priceBasis: pack` désigne l’unité commandable, y compris une
pièce ; un tarif au kilogramme ou à l’unité contenue ne vaut pas prix de colis.
Les paniers relus chez le fournisseur gardent leurs propres montants et leur mode.
Un devis ou un rapprochement ne peut réutiliser un prix devenu incompatible avec
le conditionnement, la base ou le mode de vente courant.

L’import d’un catalogue et la preuve d’une sélection promotionnelle ont des portées
distinctes. Le moteur réutilise les pages du même import vérifié pour son contrôle
promotionnel lorsque le lecteur en fournit les marqueurs. `listed` exige une fin
de parcours, des états connus sans conflit et la continuité du compte, de la
source et de l’adaptateur. Cette preuve concerne la sélection courante, pas un
historique exhaustif. Une ancienne preuve n’efface pas une collecte plus récente
incomplète. Les absences ou limites réellement observées restent explicites.

Un remplacement de lecteur invalide les relevés courants et reprend la collecte
complète, même lorsque la version du format de manifeste reste identique.
L’invalidation conserve les anciens produits et l’historique ; elle n’efface pas
les données du profil pour simuler une installation neuve.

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
restauration panier incertaine exige une intervention explicite : la reprise native
annule d’abord une commande en attente Easy CMD vide laissée par la sonde ; quand elle
ne peut plus agir seule, le propriétaire confirme depuis la demande que le panier fournisseur est propre. L’épuisement du
budget affiche le besoin d’un contrôle du moteur ; il ne fabrique pas une réussite.
Le bouton « Relancer » ouvre une nouvelle série de reprises après vérification
native du même agent au repos. Il conserve le brouillon et les blocages de connexion
ou de restauration ; un agent occupé ne reçoit pas une seconde relance.

Les limites de réseau, d’autorité et d’écriture restent celles du broker natif.
Aucune commande finale ni aucun paiement n’est transmis par ces tests. Ce registre
concerne la création native ; les réparations des connecteurs déjà activés gardent
leurs contrôles et leur cycle d’incidents existants.
