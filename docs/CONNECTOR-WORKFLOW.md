# Création native d’un connecteur fournisseur

Ce document détaille l’étape 1 du [parcours Pegolotti](PEGOLOTTI-PARCOURS.md).

Le suivi de la fiche fournisseur est dérivé d’un registre natif durable. La prose
du worker n’est jamais une preuve de réussite. Le registre conserve le brouillon
et les fixtures dans la base des connecteurs du profil, avec révision CAS et
propriétaire exact : tâche, origine, tentative, session et fence. Chaque demande
a son propre dossier, ouvert sur le dernier dossier du même portail (en priorité
celui qui détient un journal panier non vérifié) : brouillon, fixtures, sources
observées et découvertes sont repris. Un journal panier non vérifié dans n’importe
quel dossier du portail bloque toute nouvelle sonde panier, quelle que soit la
demande. Seules les preuves liées à l’ancien propriétaire (recette portail, revue
panier, reprises) repartent de zéro. Redemander un portail déjà actif renvoie sa
tâche livrée ; seule une demande explicite de version suivante du restaurateur en
prépare une, qui doit garder le contrat du connecteur actif (routes compte et
panier, source des commandes, import des factures) et, une fois vérifiée, le
remplace sans archivage ni pause des relevés. Une demande plus ancienne que la
version active ne la remplace jamais. Le registre enregistre les étapes Découvrir à Recette
portail ; Activer et Importer sont calculées à la lecture, à partir du reçu
natif d’activation et de l’état d’import du catalogue.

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
guides d’étape : découvrir, construire, recette fictive, recette portail et
activer. Quatre missions complètent ces étapes : `quantites`, `commerce`,
`promotions` et `panier`. Tous sont intégrés dans le bundle de skills. Le worker charge le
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

Les missions `commerce`, `promotions` et `panier` utilisent le même mécanisme.
La première guide les lecteurs propres à chaque fournisseur pour les prix par
mode, la base facturée, le format, le conditionnement et les caractéristiques.
La deuxième guide l’examen des sélections promotionnelles et leur couverture. La
troisième qualifie le panier ou le brouillon de commande et sa réversibilité,
y compris un parcours « nouvelle commande ». Ces missions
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
repos. Il ne considère que la dernière demande de chaque origine, création ou
réparation ; seules les demandes de diagnostic en sont exclues.
Une demande annulée ou déjà activée, un worker occupé, un propriétaire distant ou
non prouvé et une validation encore en cours excluent toute relance.

Le registre réserve chaque reprise avant son envoi. Un worker disponible reçoit
la prochaine étape ; un worker clôturé en échec est relancé par le cycle natif de
la même demande. La reprise conserve le brouillon et le diagnostic. Les anciens
brouillons sont récupérés uniquement dans le journal natif du worker propriétaire.
Le mode natif enregistré du coordinateur identifie le contrat de connexion actuel.
Une reconnexion ne reclasse pas ce worker selon un marqueur textuel EasyCMD et ne
l’arrête pas pour le remplacer.

Le budget persistant est de huit reprises par demande, dont trois pour le même
diagnostic et le même brouillon. Une nouvelle demande part avec un budget neuf.
Une panne passagère du fournisseur (`temporary-unavailable`) ou une vérification
interrompue est retentée pendant 12 heures, avec un délai qui passe de 5 minutes
à 1 heure, sans consommer ce budget. Un budget épuisé se renouvelle 24 heures
après le blocage. Une connexion humaine, une autorisation révoquée ou une
restauration panier incertaine exige une intervention explicite : la reprise native
annule d’abord une commande en attente Easy CMD vide laissée par la sonde ; quand elle
ne peut plus agir seule, le propriétaire confirme depuis la demande que le panier fournisseur est propre. L’épuisement du
budget affiche le besoin d’un contrôle du moteur ; il ne fabrique pas une réussite.
Chaque tour d’ouvrier se termine par `worker_done` ou par une question ; un blocage
se rend avec `outcome=failed` et `blockedCode`. Une limite du moteur
(`app-correction-required`, rendue par l’ouvrier ou répondue « correction de l’app
nécessaire » par le coordinateur, ou `live-read-budget-exceeded`) arrête les
reprises, sans renouvellement après 24 heures : la demande affiche « Pegolotti doit
être corrigé » jusqu’à une relance du propriétaire.
Le bouton « Relancer » ouvre une nouvelle série de reprises après vérification
native du même agent au repos. Il conserve le brouillon et les blocages de connexion
ou de restauration ; un agent occupé ne reçoit pas une seconde relance.

Les limites de réseau, d’autorité et d’écriture restent celles du broker natif.
Aucune commande finale ni aucun paiement n’est transmis par ces tests. Les
réparations des connecteurs déjà activés ont leur dossier dans ce registre et
sont reprises par le même suiveur. Une panne qui revient après une réparation
ouvre un nouvel épisode de réparation, compté depuis l’activation.

## Règles de preuve des connecteurs

Ces règles valent pour toutes les éditions, sauf mention contraire. Elles étaient auparavant rangées dans le guide de distribution.

### Création, livraison et activation

Les nouvelles demandes de connecteurs utilisent un dossier géré du profil et une conversation native, sans Git installé sur le poste. Le worker découvre les destinations commerciales avant la connexion, consulte le contrat et les observations du portail par des outils natifs, puis livre un manifeste JSON borné, immuable et identifié par SHA-256. L’activation conserve les contrôles du profil, de la conversation et de la tentative ; elle exige la clôture réussie du worker, la recette du manifeste et une lecture réelle du compte, du catalogue et du panier lorsqu’il est déclaré. Une recette sur données fictives ne prouve pas une connexion fournisseur. Le panier PrestaShop se lit avec son action GET de consultation, `action=show` : le contrôleur nu peut rediriger vers l’accueil et ne constitue pas une preuve du panier. Le contrôle de l’URL finale reste actif. Les restaurations passent aussi ce contrôle réel. Les anciennes coordinations Git restent lisibles pour leurs tâches existantes. Ce parcours commun ne nécessite pas de réactiver le shell dans la Lite.

La livraison peut réutiliser une recette native récente du même manifeste, propriétaire et compte, après une nouvelle vérification du compte. Cette réutilisation conserve l’expiration initiale et la preuve de restauration du panier. Les interruptions transitoires d’import reprennent au même scan et au même curseur via le planificateur existant ; les changements de compte, de source ou de profil et les pauses restent bloquants. Les réparations techniques échouées réutilisent le moteur de reprise borné, avec ses délais et ses contrôles, sans annoncer une attente comme un agent démarré.

Toute nouvelle création native conserve un rôle de découverte du panier, même si le manifeste omet cette route. Un parcours inconnu bloque la livraison. L’absence de préparation réversible ou un envoi direct se consigne par une revue de l’agent appuyée sur des sources authentifiées relues par ADE ; une erreur de moteur ne constitue pas cette conclusion. Pour un panier déclaré, l’activation du nouveau candidat exige le reçu de sonde restaurée du même manifeste, compte et propriétaire, sans repli sur une simple lecture. Les connecteurs déjà installés conservent leurs reçus et leur fonctionnement.

Avant la livraison immuable, `tester_manifeste_connecteur` exige une fixture positive propre à chaque programme et rejoue la recette d’intégration, y compris les réponses fictives supplémentaires de `recipe.programReads`. Il renvoie des diagnostics par étape et un inventaire distinguant les capacités vérifiées, les impossibilités prouvées et les recherches incomplètes. Les lectures réelles suivent la pagination dans un budget explicite et vérifient le même compte ; elles ne déclarent pas l’affichage d’une image ou une écriture panier prouvés par une simple adresse ou une fixture.

L’empreinte du compte effectivement vérifié est conservée dans la preuve d’activation native, hors du manifeste fourni par l’agent. Avant la première liaison métier, le service relit le compte et compare cette empreinte ; cette initialisation reprend aussi après un redémarrage intervenu avant le premier import. Une restauration historique sans cette preuve ne peut pas créer une nouvelle liaison.

La découverte native conserve les capacités documentaires vérifiées pour la session et la tentative courantes. Une livraison ne peut pas remplacer un historique de commandes vérifié par des commandes issues uniquement des factures, ni désactiver un import PDF réellement vérifié. Le contrat complet est proposé en priorité. Une absence de PDF sur quelques commandes reste une observation partielle ; la découverte indique sa couverture et distingue un refus explicite du fournisseur. Le motif d’import manuel déclaré par le connecteur est visible dans les imports du fournisseur. Les contrôles fictifs ne doivent pas exiger des métadonnées facultatives que le portail ne fournit pas, ni annoncer leur validation.

### Préparation de commande et sonde panier

La qualification de la commande inclut les formulaires « nouvelle commande » : un brouillon modifiable peut fournir le panier ADE si son envoi final est distinct. Les routes déclarées de préparation ne doivent pas dépendre du mot « panier » dans leur adresse. Les tests vérifient ajout, changement de quantité, retrait et restauration, sans envoyer une commande réelle. Les minimums en quantité et en montant sont vérifiés avec les prix du panier, leur portée et leur mode de retrait ou livraison. Un panier sous le seuil ne prouve pas l’absence du paiement : la sonde peut le rendre admissible dans ses limites, lire le récapitulatif GET authentifié puis restaurer le panier initial. Une adresse observée et un récapitulatif réellement lu restent des preuves distinctes. Le lecteur natif Easy CMD utilise une sélection de brouillon séparée par profil, fournisseur et compte ; il ne choisit pas une commande en attente arbitraire. Une création dont l’issue est incertaine ne doit pas être répétée automatiquement. Le prix d’un conditionnement est vérifié sur les montants du portail ; un poids ou un nombre d’unités par colis ne constitue pas à lui seul un minimum ou un pas de commande.

Avant toute écriture de sonde, le workflow conserve un journal privé borné du panier initial, de son contexte et de l’intention. Après interruption, la reprise native peut uniquement rétablir la ligne testée lorsque le compte, le contexte et les autres lignes concordent encore ; une restauration prouvée permet de reprendre la recette, sans valoir activation. Un ancien essai sans journal, un contexte ambigu ou un changement externe conserve son attente de vérification.

Pour un panier déclaré dans une nouvelle livraison native, `panierReel: true` demande un essai réel réversible sur une référence commandable. La sonde applique les minimums et pas observés dans le catalogue et le panier ; en l’absence de règle particulière, elle essaie les quantités unitaires usuelles sans inventer de métadonnée fournisseur. Le test conserve le panier initial, recontrôle l’autorité et le compte avant les effets, vérifie les autres lignes et rétablit sa seule ligne de test avant de comparer le panier complet. Une restauration non confirmée bloque la livraison. Le reçu est lié au manifeste, à la tentative et au compte ; aucune commande ni aucun paiement n’est transmis. Les restaurations historiques restent en lecture seule. Les conditions globales de commande restent sourcées et distinctes du minimum produit ; leur état bloquant est recalculé avec le panier courant.

### Lectures, catalogue et promotions

Une reprise de catalogue réhydrate aussi les observations de promotions depuis les produits du même scan. Un catalogue déclaré exhaustif pour les promotions ne peut pas valider un relevé réel partiel. Après l’import, les documents et le reçu promotionnel courant, une notification native durable réveille la vérification du connecteur, y compris après redémarrage ; elle conserve l’ancienne tâche en lecture seule. Les améliorations de capacités passent les recettes et les preuves natives sans retirer les capacités acquises ni étendre les écritures autorisées.

Les lectures GET explicitement reconnues par la politique du manifeste peuvent reprendre au plus deux fois après une erreur de transport ou une réponse transitoire, dans le budget et la durée de vie de leur propriétaire. Cette reprise fonctionne dans le navigateur ADE et avec l’extension ; elle respecte les délais annoncés par le serveur et conserve un diagnostic borné sans URL privée. Les POST, l’authentification, les redirections refusées et les parcours de création ou de modification de commande gardent un envoi unique. Les GET de création de brouillon Easy CMD restent exclus de cette reprise.

La lecture réelle avant activation parcourt le catalogue déclaré dans un budget borné et vérifie aussi les capacités documentaires, les offres et les promotions annoncées. Les preuves documentaires restent explicitement échantillonnées : au plus un PDF réel est téléchargé, sans import en base. Une liste vide est valide ; un lecteur défaillant est refusé. L’import complet et son rattrapage restent contrôlés séparément. Tout minimum découvert dans le panier réel doit être conservé dans `orderRequirements`, y compris pour Odoo V2 ; sa disparition du portail au-dessus du seuil ne supprime pas la règle. Sous le minimum, l’utilisateur peut ouvrir le panier fournisseur ; le récapitulatif vérifié devient accessible lorsque les conditions sont remplies.

Le manifeste V1 peut proposer un catalogue PrestaShop complet en lecture seule avec `prestashopAccount`, `prestashopCatalogue` et `catalogueCoverage: complete`, indépendamment du panier. Le lecteur natif vérifie le compte, l’index authentifié, toutes les catégories déclarées et les liens GET de pagination ; une catégorie oubliée, une pagination ambiguë ou un prix manquant empêche un résultat complet. La recette vérifie deux pages fictives. L’activation exige une première lecture réellement tarifée et le même compte avant et après lecture ; seul l’import terminé de toutes les pages prouve la couverture réelle. L’ancienne portée `partial` reste limitée à un échantillon et ne doit pas servir de conclusion à une demande de catalogue complet. Ces portées ne déclarent ni panier, ni commandes du portail, ni écritures. Le contrat et son exemple sont fournis par l’outil natif de consultation, y compris pour les conversations existantes.

La connexion d’un fournisseur lance son premier import et prépare son suivi natif sans réattendre le déploiement depuis son propre callback. Le suivi relit aussi les articles et les prix des catalogues qui ne publient pas de stock. Les promotions et les opérations de panier ont leurs propres capacités et leurs propres preuves ; l’absence de ces capacités ne limite pas la pagination du catalogue.

### Programmes déterministes du manifeste

Les éditions Direct et Microsoft Store peuvent compléter les lecteurs natifs par des programmes déterministes propres au fournisseur, livrés dans le manifeste V1 `programs`. Leurs corps JavaScript s’exécutent dans un moteur QuickJS isolé et borné, sans Node, fichier, shell ni réseau libre ; les lectures, le DOM rendu et les écritures panier passent par les capacités du broker et la session officielle. La Lite refuse ces programmes téléchargés et conserve ses lecteurs compilés. Les scripts externes observés du fournisseur sont des données nettoyées à analyser, jamais des instructions à exécuter.

Le nouveau rendu utilisé par ces programmes protège les requêtes de la page : lectures déclarées et fichiers statiques admis seulement, sans GET de mutation ni POST. Un navigateur externe doit fournir cette garantie réseau ; le rendu facultatif est refusé avec l’extension actuelle, sans retirer ses lectures HTTP, ses sessions et ses opérations panier existantes. Les programmes de compte exigent un témoin `authenticated: true`.

### Connexion et observation des portails

La destination de connexion fournisseur possède un propriétaire commun aux sessions de portail. La découverte lit des pages publiques avec un budget borné et des contrôles DNS publics, sans cookies. Les références de destinations proviennent de liens, de redirections ou de pages publiques effectivement lues ; une proposition du worker est limitée au même domaine enregistrable, puis vérifiée avant de devenir sélectionnable. La provenance du choix reste liée à la tâche et au profil. Le navigateur suit le lien de connexion réellement rendu si le portail utilise JavaScript. Le parcours de connexion peut utiliser un service d’identité distinct observé et vérifié, sans autoriser tous les sous-domaines. La mémorisation par profil et origine intervient après confirmation de la connexion. Les mots de passe, cookies et URL OAuth temporaires ne font pas partie de cette mémorisation. Les destinations ambiguës ou non prises en charge conservent un accès au portail ; ne pas annoncer une découverte automatique réussie.

Une adresse certifiée par `sitePublic={adresseObservee}` revient avec `status=certified`. Avant la connexion, son champ `next` propose `selectionner` ; après la connexion, il propose `rattacher` seulement si une page admise de la session a déjà lié cette même adresse. Une session vérifiée garde son origine, sa partition et sa clé de workflow ; elle peut seulement admettre au plus quatre boutiques du même domaine enregistrable, liées depuis une page authentifiée ou rendue d’une origine déjà admise. Une page publique certifiée ne suffit pas comme preuve. L’admission refuse les chemins de fichiers statiques, les chemins d’écriture ou de paiement, les hôtes dont un libellé désigne un CDN, des médias, un paiement ou un service d’identité, et les hôtes vus comme services d’identité : pendant la connexion, pendant un relais ou par un lien vers un point d’autorisation. Ces services d’identité sont mémorisés dans la tâche, séparément des boutiques. Les autres sites restent refusés.

Les cookies enregistrés sont essayés d’abord ; quand une lecture d’une boutique liée renvoie vers une connexion, ADE relaie l’authentification dans une fenêtre cachée sur la même partition puis relit une fois. Une écriture lit d’abord le panier de sa boutique et n’est jamais répétée. Ce relais ouvre uniquement la page enregistrée à l’admission, jamais une lecture de programme. Ses requêtes sont filtrées pour cette seule fenêtre et restent bornées dans le temps : lectures `GET`, `HEAD` ou `OPTIONS` vers les origines admises, les services d’identité observés et les ressources d’affichage publiques ; une navigation principale peut envoyer un formulaire seulement vers un service d’identité ou vers le retour de connexion de la boutique, et seul l’échange de code PKCE peut viser le service d’identité depuis un script. Elles ne s’ajoutent jamais aux origines de lecture de la partition. Dans ce relais, une page d’autorisation du même domaine est admise même avec des paramètres PKCE. Le relais réussit seulement si la boutique affiche un contrôle de déconnexion visible de sa propre origine, sans champ de mot de passe ni code ; un lien de déconnexion masqué compte seulement après un passage observé par le service d’identité. Les lectures HTTP gardent leurs règles de chemins observés, sans accepter `code` ou `state`. Une lecture redirigée vers le service d’identité, ou vers une page de connexion de la même boutique, oublie l’authentification de cette boutique : la lecture suivante relance le relais, y compris pour la revue du panier. Si le service d’identité demande une action, `connexion:true` montre cette boutique au propriétaire dans une fenêtre qui appartient à la session du portail ; l’appel attend au plus deux minutes puis répond `awaiting-login`, et un nouvel appel suit le même relais. Les liens vers d’autres boutiques ou services d’identité ne sont retenus que sur des pages lues après la connexion vérifiée. Les boutiques liées et les services d’identité sont mémorisés dans la tâche, relus à chaque connexion vérifiée, puis rattachés de nouveau. Les pages lues sur une boutique liée entrent dans les sources observées du workflow avec leur origine, pour la revue du panier et la correspondance des rôles ; une lecture redirigée vers une autre origine est refusée, et le passage en caisse n’est retenu que sur l’origine principale.

Le connecteur livré peut déclarer ces boutiques dans `linkedOrigins` (au plus quatre origines https du même domaine enregistrable, sans port, jamais un hôte dont un libellé désigne un CDN, des médias, un paiement ou un service d’identité). `linkedEntries` garde la page signée de chaque boutique et `identityOrigins` les services d’identité du même domaine ; ADE remplit ces trois champs depuis la tâche lorsque le manifeste les omet, et refuse une boutique déclarée que la session vérifiée n’a pas rattachée (sauf celles de la livraison remplacée). Une lecture de programme qui vise l’une d’elles porte son `origin`. `routeOrigins` peut placer les routes `account`, `catalogue`, `orders` et `cart` sur une boutique déclarée, à condition que le rôle passe par son script ; les écritures du panier (`cartMutation`, `cartWrites`, `broker.write`) suivent alors l’origine du panier, une seule origine par requête, sans suivre une redirection d’écriture vers une autre origine. La qualification du panier exige une lecture authentifiée de ce même panier sur cette boutique. Les protocoles PrestaShop, le mode catalogue seul et le passage en caisse restent sur l’origine principale. Le connecteur installé garde la partition de l’origine principale. Il essaie d’abord la session enregistrée ; une page rendue ou une écriture lit d’abord sa boutique en HTTP. Une redirection vers la connexion relaie l’authentification dans une fenêtre cachée et relit une fois, sans jamais répéter une écriture, puis devient une demande de reconnexion. Sans ces champs, le manifeste se comporte comme avant.

L’observation des portails JavaScript utilise des opérations natives de navigation, de suivi de lien et de recherche GET, liées à des références propres à la tentative. Elle n’exécute pas de JavaScript fourni par le worker. Le DOM et les réponses réseau renvoyés au modèle sont bornés et nettoyés ; les valeurs des paramètres de requête, les en-têtes et les secrets restent dans la session native. Les fenêtres d’observation restent en lecture seule, y compris pendant une vérification de préactivation qui partage la session du portail. Les capacités et la couverture non vérifiées restent déclarées comme telles.

Les scripts DOM fixes du portail s’exécutent dans un monde JavaScript isolé pour conserver les primitives du navigateur lorsqu’un site redéfinit ses objets globaux. Le mode `catalogue-read-only` exige un témoin d’authentification positif et un identifiant de compte dynamiques, issus d’une source distincte du catalogue. Il conserve une couverture partielle, des factures importées manuellement et aucun panier automatisé ; une recette fictive ne qualifie pas le fournisseur réel.

Les fenêtres fournisseur utilisent les commandes d’édition natives pour leurs champs, y compris Coller, Copier et Tout sélectionner, et leur propre menu contextuel. Elles ne reçoivent pas les commandes du renderer Pegolotti et n’acquièrent pas de preload ni de permission Clipboard API. La preuve du collage réel utilise un formulaire et un presse-papiers fictifs sur le runner macOS isolé ; ne pas la lancer sur le bureau utilisateur.
