# Distribution de Pegolotti ADE

## Consigne de publication et applications locales

Depuis le 7 décembre 2026, aucune nouvelle modification ne doit être envoyée aux Stores sans une nouvelle demande explicite de l’utilisateur. Les dossiers déjà en cours restent tels quels. Ce gel inclut les paquets, fiches, justificatifs, soumissions de revue et publications ; il ne bloque pas le développement ni les installations locales.

L’utilisateur demande la coexistence de l’édition normale et de la Lite sur son Mac. L’édition normale doit redevenir son application quotidienne ; la Lite conserve son identité Apple et son profil existants. Avant leur installation simultanée, séparer les identités de l’édition directe, les noms d’installation, les protocoles et la découverte des services locaux. Ne pas modifier une identité déjà envoyée à Apple pour résoudre une collision locale. Les bases des deux applications restent séparées : aucune ouverture concurrente d’un même profil, aucune synchronisation implicite et aucune migration avant inventaire des données et sauvegarde des données uniques.

## Une base commune, trois canaux

`main` contient le code commun. Les interfaces, les schémas de données et les modules métier évoluent dans les mêmes fichiers pour toutes les distributions. Une branche par système ou par Store ne doit pas devenir une seconde base de produit.

| Canal           | Sélection de compilation                           | Capacités                                        | Mise à jour                    |
| --------------- | -------------------------------------------------- | ------------------------------------------------ | ------------------------------ |
| Direct          | `PEGOLOTTI_DISTRIBUTION=direct`, valeur par défaut | Fonctions standard de la plateforme              | Paquets et manifests Pegolotti |
| Mac App Store   | `PEGOLOTTI_DISTRIBUTION=mac-app-store`             | Lite, sandbox Apple, moteurs et modules intégrés | Apple exclusivement            |
| Microsoft Store | `PEGOLOTTI_DISTRIBUTION=microsoft-store`           | Bureau Windows full trust, capacités standard    | Microsoft exclusivement        |

La politique d’exécution est dans `src/shared/distribution/distribution-policy.ts`. Le code spécifique au sandbox Apple utilise `isMacAppStoreBuild`. Une nouvelle restriction ne doit pas être appliquée aux deux Stores simplement parce qu’ils sont des Stores. Les clients mobiles et les hôtes distants conservent leurs propres capacités ; ne pas déduire celles d’un hôte distant du canal du client.

Les assistants métier locaux Pegolotti des éditions Direct et Microsoft Store utilisent l’accès complet dès leur préparation, afin d’exécuter les actions demandées sans confirmation technique répétée. La politique est centralisée dans `src/shared/bots/pegolotti-assistant-permissions.ts`. Les conversations existantes de ces assistants sont migrées lorsqu’elles sont au repos ; leur mode enregistré et leur mode d’exécution restent cohérents. Les choix explicites des conversations génériques sont conservés. Cette politique ne remplace ni la connexion du compte, ni le consentement au partage avec un fournisseur d’IA, ni les permissions système, ni les validations métier natives.

Les métadonnées Electron MAS/Windows Store empêchent aussi l’activation accidentelle de l’updater direct. L’installation de maintenance externe est indisponible sur les deux canaux Store. Sous Windows Store, le manifeste porte les protocoles et l’identité de l’application ; Windows conserve son AUMID natif.

L’assistant local de l’édition Mac App Store conserve les outils métier Pegolotti et la lecture d’images autorisée par le sandbox Apple. Il ne propose pas de shell, d’exécution de code, de modification générique de fichiers par patch ni de sous-agents natifs Codex. Ces outils ne peuvent pas être réactivés par les arguments ou la configuration d’une conversation. Les choix Demander, Automatique et Accès complet gardent leurs propres autorisations ; aucun passage implicite en accès complet n’est effectué. Les autres distributions et les assistants exécutés sur un hôte distant gardent leurs capacités.

Les outils métier intégrés utilisent des outils dynamiques ou le relais MCP HTTP local du processus principal. Le Codex local MAS accepte les serveurs MCP HTTP(S), sans commande d’en-têtes ; il refuse les serveurs stdio, y compris depuis les réglages experts et lors du contrôle d’un outil enregistré. Les applications ChatGPT implicitement accessibles depuis le compte connecté sont désactivées : elles ne représentent pas les données du profil Pegolotti local. Les outils dynamiques et MCP métier restent disponibles. Les notifications exécutables, hooks, captures de shell et plugins natifs Codex sont désactivés ; les plugins métier Pegolotti restent disponibles. Les exporteurs OTel de ce moteur sont désactivés avant son lancement. Le propriétaire vérifie la configuration officielle avant une activation ou un rechargement et conserve les contrôles d’annulation avant l’envoi.

Le transport RPC local utilise un socket Unix sur Mac. Si le chemin du profil et celui du dossier temporaire du sandbox dépassent tous deux la limite Unix, l’édition Mac App Store utilise un port dynamique lié exclusivement à `127.0.0.1`. Ce transport conserve le protocole local, son jeton privé, ses contrôles de provenance, ses limites et son annulation ; il ne réactive pas le terminal interactif. Les autres erreurs de socket ne déclenchent pas ce repli. Windows conserve ses tubes nommés, les éditions directes leurs transports habituels.

Les nouvelles demandes de connecteurs utilisent un dossier géré du profil et une conversation native, sans Git installé sur le poste. Le worker découvre les destinations commerciales avant la connexion, consulte le contrat et les observations du portail par des outils natifs, puis livre un manifeste JSON borné, immuable et identifié par SHA-256. L’activation conserve les contrôles du profil, de la conversation et de la tentative ; elle exige la clôture réussie du worker, la recette du manifeste et une lecture réelle du compte, du catalogue et du panier lorsqu’il est déclaré. Une recette sur données fictives ne prouve pas une connexion fournisseur. Le panier PrestaShop se lit avec son action GET de consultation, `action=show` : le contrôleur nu peut rediriger vers l’accueil et ne constitue pas une preuve du panier. Le contrôle de l’URL finale reste actif. Les restaurations passent aussi ce contrôle réel. Les anciennes coordinations Git restent lisibles pour leurs tâches existantes. Ce parcours commun ne nécessite pas de réactiver le shell dans la Lite.

La qualification de la commande inclut les formulaires « nouvelle commande » : un brouillon modifiable peut fournir le panier ADE si son envoi final est distinct. Les routes déclarées de préparation ne doivent pas dépendre du mot « panier » dans leur adresse. Les tests vérifient ajout, changement de quantité, retrait et restauration, sans envoyer une commande réelle. Les minimums en quantité et en montant sont vérifiés avec les prix du panier, leur portée et leur mode de retrait ou livraison. Un panier sous le seuil ne prouve pas l’absence du paiement : la sonde peut le rendre admissible dans ses limites, lire le récapitulatif GET authentifié puis restaurer le panier initial. Une adresse observée et un récapitulatif réellement lu restent des preuves distinctes. Le lecteur natif Easy CMD utilise une sélection de brouillon séparée par profil, fournisseur et compte ; il ne choisit pas une commande en attente arbitraire. Une création dont l’issue est incertaine ne doit pas être répétée automatiquement. Le prix d’un conditionnement est vérifié sur les montants du portail ; un poids ou un nombre d’unités par colis ne constitue pas à lui seul un minimum ou un pas de commande.

La livraison peut réutiliser une recette native récente du même manifeste, propriétaire et compte, après une nouvelle vérification du compte. Cette réutilisation conserve l’expiration initiale et la preuve de restauration du panier. Les interruptions transitoires d’import reprennent au même scan et au même curseur via le planificateur existant ; les changements de compte, de source ou de profil et les pauses restent bloquants. Les réparations techniques échouées réutilisent le moteur de reprise borné, avec ses délais et ses contrôles, sans annoncer une attente comme un agent démarré.

Avant toute écriture de sonde, le workflow conserve un journal privé borné du panier initial, de son contexte et de l’intention. Après interruption, la reprise native peut uniquement rétablir la ligne testée lorsque le compte, le contexte et les autres lignes concordent encore ; une restauration prouvée permet de reprendre la recette, sans valoir activation. Un ancien essai sans journal, un contexte ambigu ou un changement externe conserve son attente de vérification.

Une reprise de catalogue réhydrate aussi les observations de promotions depuis les produits du même scan. Un catalogue déclaré exhaustif pour les promotions ne peut pas valider un relevé réel partiel. Après l’import, les documents et le reçu promotionnel courant, une notification native durable réveille la vérification du connecteur, y compris après redémarrage ; elle conserve l’ancienne tâche en lecture seule. Les améliorations de capacités passent les recettes et les preuves natives sans retirer les capacités acquises ni étendre les écritures autorisées.

Toute nouvelle création native conserve un rôle de découverte du panier, même si le manifeste omet cette route. Un parcours inconnu bloque la livraison. L’absence de préparation réversible ou un envoi direct se consigne par une revue de l’agent appuyée sur des sources authentifiées relues par ADE ; une erreur de moteur ne constitue pas cette conclusion. Pour un panier déclaré, l’activation du nouveau candidat exige le reçu de sonde restaurée du même manifeste, compte et propriétaire, sans repli sur une simple lecture. Les connecteurs déjà installés conservent leurs reçus et leur fonctionnement.

Les éditions Direct et Microsoft Store peuvent compléter les lecteurs natifs par des programmes déterministes propres au fournisseur, livrés dans le manifeste V1 `programs`. Leurs corps JavaScript s’exécutent dans un moteur QuickJS isolé et borné, sans Node, fichier, shell ni réseau libre ; les lectures, le DOM rendu et les écritures panier passent par les capacités du broker et la session officielle. La Lite refuse ces programmes téléchargés et conserve ses lecteurs compilés. Les scripts externes observés du fournisseur sont des données nettoyées à analyser, jamais des instructions à exécuter.

Le nouveau rendu utilisé par ces programmes protège les requêtes de la page : lectures déclarées et fichiers statiques admis seulement, sans GET de mutation ni POST. Un navigateur externe doit fournir cette garantie réseau ; le rendu facultatif est refusé avec l’extension actuelle, sans retirer ses lectures HTTP, ses sessions et ses opérations panier existantes. Les programmes de compte exigent un témoin `authenticated: true`.

Avant la livraison immuable, `tester_manifeste_connecteur` exige une fixture positive propre à chaque programme et rejoue la recette d’intégration, y compris les réponses fictives supplémentaires de `recipe.programReads`. Il renvoie des diagnostics par étape et un inventaire distinguant les capacités vérifiées, les impossibilités prouvées et les recherches incomplètes. Les lectures réelles suivent la pagination dans un budget explicite et vérifient le même compte ; elles ne déclarent pas l’affichage d’une image ou une écriture panier prouvés par une simple adresse ou une fixture.

Les lectures GET explicitement reconnues par la politique du manifeste peuvent reprendre au plus deux fois après une erreur de transport ou une réponse transitoire, dans le budget et la durée de vie de leur propriétaire. Cette reprise fonctionne dans le navigateur ADE et avec l’extension ; elle respecte les délais annoncés par le serveur et conserve un diagnostic borné sans URL privée. Les POST, l’authentification, les redirections refusées et les parcours de création ou de modification de commande gardent un envoi unique. Les GET de création de brouillon Easy CMD restent exclus de cette reprise.

Pour un panier déclaré dans une nouvelle livraison native, `panierReel: true` demande un essai réel réversible sur une référence commandable. La sonde applique les minimums et pas observés dans le catalogue et le panier ; en l’absence de règle particulière, elle essaie les quantités unitaires usuelles sans inventer de métadonnée fournisseur. Le test conserve le panier initial, recontrôle l’autorité et le compte avant les effets, vérifie les autres lignes et rétablit sa seule ligne de test avant de comparer le panier complet. Une restauration non confirmée bloque la livraison. Le reçu est lié au manifeste, à la tentative et au compte ; aucune commande ni aucun paiement n’est transmis. Les restaurations historiques restent en lecture seule. Les conditions globales de commande restent sourcées et distinctes du minimum produit ; leur état bloquant est recalculé avec le panier courant.

La lecture réelle avant activation parcourt le catalogue déclaré dans un budget borné et vérifie aussi les capacités documentaires, les offres et les promotions annoncées. Les preuves documentaires restent explicitement échantillonnées : au plus un PDF réel est téléchargé, sans import en base. Une liste vide est valide ; un lecteur défaillant est refusé. L’import complet et son rattrapage restent contrôlés séparément. Tout minimum découvert dans le panier réel doit être conservé dans `orderRequirements`, y compris pour Odoo V2 ; sa disparition du portail au-dessus du seuil ne supprime pas la règle. Sous le minimum, l’utilisateur peut ouvrir le panier fournisseur ; le récapitulatif vérifié devient accessible lorsque les conditions sont remplies.

L’empreinte du compte effectivement vérifié est conservée dans la preuve d’activation native, hors du manifeste fourni par l’agent. Avant la première liaison métier, le service relit le compte et compare cette empreinte ; cette initialisation reprend aussi après un redémarrage intervenu avant le premier import. Une restauration historique sans cette preuve ne peut pas créer une nouvelle liaison.

La destination de connexion fournisseur possède un propriétaire commun aux sessions de portail. La découverte lit des pages publiques avec un budget borné et des contrôles DNS publics, sans cookies. Les références de destinations proviennent de liens, de redirections ou de pages publiques effectivement lues ; une proposition du worker est limitée au même domaine enregistrable, puis vérifiée avant de devenir sélectionnable. La provenance du choix reste liée à la tâche et au profil. Le navigateur suit le lien de connexion réellement rendu si le portail utilise JavaScript. Le parcours de connexion peut utiliser un service d’identité distinct observé et vérifié, sans autoriser tous les sous-domaines. La mémorisation par profil et origine intervient après confirmation de la connexion. Les mots de passe, cookies et URL OAuth temporaires ne font pas partie de cette mémorisation. Les destinations ambiguës ou non prises en charge conservent un accès au portail ; ne pas annoncer une découverte automatique réussie.

L’observation des portails JavaScript utilise des opérations natives de navigation, de suivi de lien et de recherche GET, liées à des références propres à la tentative. Elle n’exécute pas de JavaScript fourni par le worker. Le DOM et les réponses réseau renvoyés au modèle sont bornés et nettoyés ; les valeurs des paramètres de requête, les en-têtes et les secrets restent dans la session native. Les fenêtres d’observation restent en lecture seule, y compris pendant une vérification de préactivation qui partage la session du portail. Les capacités et la couverture non vérifiées restent déclarées comme telles.

Les scripts DOM fixes du portail s’exécutent dans un monde JavaScript isolé pour conserver les primitives du navigateur lorsqu’un site redéfinit ses objets globaux. Le mode `catalogue-read-only` exige un témoin d’authentification positif et un identifiant de compte dynamiques, issus d’une source distincte du catalogue. Il conserve une couverture partielle, des factures importées manuellement et aucun panier automatisé ; une recette fictive ne qualifie pas le fournisseur réel.

Les fenêtres fournisseur utilisent les commandes d’édition natives pour leurs champs, y compris Coller, Copier et Tout sélectionner, et leur propre menu contextuel. Elles ne reçoivent pas les commandes du renderer Pegolotti et n’acquièrent pas de preload ni de permission Clipboard API. La preuve du collage réel utilise un formulaire et un presse-papiers fictifs sur le runner macOS isolé ; ne pas la lancer sur le bureau utilisateur.

Un fournisseur de modèles nécessitant une commande auxiliaire d’authentification locale n’est pas utilisable par ce moteur MAS. Cela inclut le fournisseur intégré `gcp`, qui ajoute une commande `gcloud` par défaut, et les fournisseurs natifs Amazon Bedrock dont le SDK peut lancer une commande d’identification AWS. Ces restrictions s’appliquent aussi au fournisseur conservé d’une conversation reprise. Un fournisseur HTTP compatible sans commande auxiliaire ou un hôte distant restent possibles. Les connexions Google des modules métier ont leur propre parcours.

Le mode CLI `--oss` est refusé pour ce moteur local, car son initialisation peut lancer un programme LM Studio avant même la création d’une conversation. Un service de modèles déjà disponible peut être configuré comme fournisseur HTTP compatible.

Le manifeste V1 peut proposer un catalogue PrestaShop complet en lecture seule avec `prestashopAccount`, `prestashopCatalogue` et `catalogueCoverage: complete`, indépendamment du panier. Le lecteur natif vérifie le compte, l’index authentifié, toutes les catégories déclarées et les liens GET de pagination ; une catégorie oubliée, une pagination ambiguë ou un prix manquant empêche un résultat complet. La recette vérifie deux pages fictives. L’activation exige une première lecture réellement tarifée et le même compte avant et après lecture ; seul l’import terminé de toutes les pages prouve la couverture réelle. L’ancienne portée `partial` reste limitée à un échantillon et ne doit pas servir de conclusion à une demande de catalogue complet. Ces portées ne déclarent ni panier, ni commandes du portail, ni écritures. Le contrat et son exemple sont fournis par l’outil natif de consultation, y compris pour les conversations existantes.

La connexion d’un fournisseur lance son premier import et prépare son suivi natif sans réattendre le déploiement depuis son propre callback. Le suivi relit aussi les articles et les prix des catalogues qui ne publient pas de stock. Les promotions et les opérations de panier ont leurs propres capacités et leurs propres preuves ; l’absence de ces capacités ne limite pas la pagination du catalogue.

Lors de l’import des commandes ou des factures reconstruites, les articles existants sont recherchés avant de créer une fiche. Une identité commerciale attestée réutilise la fiche existante ; une correspondance incertaine reste dans les dossiers d’achat de l’Agent Produits, qui décide du rattachement ou d’une nouvelle fiche avant sa création. Ces dossiers passent avant la revue exhaustive des catalogues, et une décision s’applique aux achats de même identité. L’agent compare aussi les fiches locales déjà présentes avant de rechercher des offres alternatives : chaque voisin confié exige une lecture et un résultat vérifié, fusion appliquée ou différence documentée. Cette comparaison conserve son reçu indépendamment des réserves de conversion et reprend lorsque les faits d’identité changent. La marque, la recette et le parfum distinguent les produits ; les formats, géométries d’emballage et origines restent documentés sur leurs références. La revue conserve un résultat métier et ses reprises après erreur ; une fin de tour Codex ne vaut pas une revue terminée. Les achats, historiques et choix explicites du restaurateur sont conservés. Une conversion de colis indéterminée ne doit pas être inventée pour permettre un rapprochement. Ce traitement utilise le même service métier sur les hôtes locaux et distants.

La découverte native conserve les capacités documentaires vérifiées pour la session et la tentative courantes. Une livraison ne peut pas remplacer un historique de commandes vérifié par des commandes issues uniquement des factures, ni désactiver un import PDF réellement vérifié. Le contrat complet est proposé en priorité. Une absence de PDF sur quelques commandes reste une observation partielle ; la découverte indique sa couverture et distingue un refus explicite du fournisseur. Le motif d’import manuel déclaré par le connecteur est visible dans les imports du fournisseur. Les contrôles fictifs ne doivent pas exiger des métadonnées facultatives que le portail ne fournit pas, ni annoncer leur validation.

## Compiler

Installer Node.js 24, la version de pnpm déclarée dans `package.json`, les dépendances racine et celles de `mobile/`. Les prérequis natifs sont décrits dans [development.md](development.md). Les constructions Windows s’effectuent sur un runner Windows et les constructions Apple sur macOS.

| Résultat                         | Commande                             |
| -------------------------------- | ------------------------------------ |
| Direct Mac, développement local  | `pnpm build:mac`                     |
| Direct Mac, signé et notarié     | `pnpm build:mac:release`             |
| Direct Windows, pilote non signé | `pnpm build:win`                     |
| Direct Windows, signé            | `pnpm build:win:release`             |
| Direct Linux                     | `pnpm build:linux`                   |
| Préparation Apple Store          | `pnpm prepare:mac:store`             |
| Apple Store, recette sandbox     | `pnpm build:mac:store --development` |
| Apple Store, distribution        | `pnpm build:mac:store`               |
| Préparation Microsoft Store      | `pnpm prepare:win:store`             |
| Microsoft Store                  | `pnpm build:win:store`               |

Les scripts Store fixent le canal avant de compiler. Ne pas modifier le profil utilisateur ou les variables de l’application installée pour changer son édition.

Pour envoyer une nouvelle compilation Apple de la même version commerciale, utiliser par exemple `PEGOLOTTI_MAS_BUILD_VERSION=1.4.270 pnpm build:mac:store`. Cette valeur fixe uniquement le `CFBundleVersion` du paquet Mac App Store ; `package.json` et `CFBundleShortVersionString` restent à la version commerciale, par exemple `1.4.269`. Sans cette variable, le numéro de build reprend la version commerciale. Le format accepté comprend un à trois entiers séparés par des points ; incrémenter ce numéro pour chaque nouvel envoi Apple. Le vérificateur et le diagnostic de compilation enregistrent les deux versions séparément. Les canaux Direct et Microsoft Store ne lisent pas cette variable.

Le module `config/pegolotti-distribution-build.cjs` centralise les chemins et les contrôles de provenance. Le canal direct garde `out/` pour la compatibilité des outils de développement. Les canaux Store utilisent `.build/pegolotti-distributions.noindex/<canal>/out/`. Chaque lot JavaScript porte une preuve du canal, du commit et de ses empreintes ; l’empaquetage vérifie ces preuves avant de préparer les composants natifs. Un paquet direct ne doit pas accepter des fichiers compilés pour un Store, ni l’inverse.

Les sorties finales Apple restent dans `.build/pegolotti-mas.noindex/`, et Microsoft dans `.build/pegolotti-microsoft-store.noindex/`. Les sorties de développement et les paquets finaux ne constituent pas une sauvegarde des données du restaurant.

L’empaquetage Apple rend les fichiers du bundle lisibles et ses dossiers traversables avant de construire le paquet, y compris le profil ajouté pendant la signature. Il revérifie ensuite la signature et ces permissions. Les deux exécutables `serve-sim` qui nécessitent `simctl spawn` dans un simulateur externe sont exclus de cette édition ; la distribution Mac directe les conserve avec ses propres entitlements.

Le catalogue des modèles du Codex intégré à l’édition Apple est dérivé de la source officielle de la même version. La préparation conserve tous les modèles, retire leurs runners incompatibles et scelle les empreintes du catalogue, de sa source et de sa licence dans `codex-runtime`. Avec Codex 0.173.0, les modèles `gpt-6.2-*` utilisent Responses standard, en conservant leurs capacités ; ce réglage de compatibilité doit être réévalué lors de la prochaine mise à jour de Codex. Une nouvelle version de Codex doit disposer de son catalogue vérifié avant de pouvoir être empaquetée ; aucune substitution par un catalogue d’une autre version n’est acceptée. Cette politique s’applique au démarrage des conversations neuves ou reprises et aux générations locales, indépendamment du modèle choisi ensuite.

Les assistants Pegolotti exécutés localement dans Lite consultent leurs guides embarqués par nom avec `lire_instructions_assistant`, sur leur MCP métier existant. Ce lecteur sert les guides canoniques et les instructions déclarées du spécialiste, sans chemin de fichier ni commande libre. Les consignes natives remplacent les prérequis CLI dans les conversations neuves et, via la mise à jour Tools/Rules, dans les fils repris. Les workers Connecteurs reçoivent ce contrat en contexte ; la délégation et `worker_done` conservent leurs contrôles et leur clôture canonique. Un processus Codex déjà ouvert peut nécessiter un redémarrage pour redécouvrir les outils MCP ajoutés. Les hôtes distants et les autres éditions conservent leur parcours existant.

Codex 0.173 conserve les déclarations des outils dynamiques d’un fil repris ou forké. Le lecteur MCP et la mise à jour des consignes ne rajoutent donc pas rétroactivement `worker_done` à un ancien fil qui ne l’avait jamais reçu. Pour cette tâche, ouvrir une nouvelle conversation du spécialiste ou un nouveau Home Chat ; l’ancien fil reste dans l’historique. Ne pas remplacer cette autorité de session par un relais MCP fondé seulement sur le bot et son dossier.

Sur macOS, les commandes directes `build:mac`, `build:mac:release` et `build:unpack` placent leurs paquets dans `.build/pegolotti-macos-direct.noindex/` par défaut, afin que Spotlight ne découvre pas les applications temporaires. Fournir ce chemin avec `--dir` aux outils de vérification et de publication. Windows et Linux conservent leur sortie directe `dist/` ; les dossiers des Stores restent distincts.

L’application installée marque les commandes de ses propres agents avec `PEGOLOTTI_INSTALLED_APP_AGENT=1`. L’empaquetage refuse alors de produire Pegolotti : un agent de l’application ne la recompile ni ne la réinstalle, il signale « correction de l’app nécessaire ». Compiler depuis un terminal ou un outil de développement extérieur à l’application installée.

Pour une application locale ARM64 sans lancer de signature, même ad hoc, ni de notarisation :

```sh
PEGOLOTTI_MAC_LOCAL_UNSIGNED=1 ORCA_BACKGROUND_LAUNCH=1 pnpm build:mac --dir --arm64 --publish never
```

Cette commande prépare uniquement le bundle dans `.build/pegolotti-macos-direct.noindex/mac-arm64/`, sans DMG ni ZIP ni publication, avec une version `-local.` et le commit source. Le mode refuse les canaux Store et les modes de release. Il conserve les octets du runtime Electron fourni, sans réécriture de son UUID ni nouvelle signature des composants. Le helper signé `Orca Agents.app` n’est pas fabriqué ; le daemon utilise son lancement de repli existant. Les contrôles de provenance JavaScript, des ressources et du runtime restent actifs. Cette compilation appartient au canal Direct ; elle ne remplace pas une recette du sandbox Lite.

Une application macOS Direct empaquetée en version `-local.` peut recevoir `PEGOLOTTI_LOCAL_USER_DATA_PATH` pour rouvrir le profil habituel à son emplacement existant. Un argument explicite `--user-data-dir` reste prioritaire, notamment pour la validation hors écran. Cet override ne déplace ni ne copie aucune donnée et n’est pas utilisé par les éditions Store ou les versions de distribution.

## Lite installable hors du Store sur Mac

L’édition Lite peut aussi être distribuée en DMG et ZIP signés Developer ID, à partir de l’application Mac App Store de production déjà vérifiée. Il s’agit du même code et du même sandbox, avec les mêmes moteurs intégrés et les mêmes capacités. Ce format ne constitue pas un quatrième canal de compilation : les cinq preuves JavaScript restent `mac-app-store` et conservent leur commit source d’origine. La copie re-signée conserve exactement son ASAR ; le paquet Store original garde sa signature Apple Distribution.

`pnpm package:mac:lite` prend explicitement l’application source, son commit et son SHA-256 ASAR, les empreintes des certificats Apple Distribution et Developer ID, la version de build, l’équipe, le profil de notarisation et une sortie neuve `.noindex` sous `.build` :

```sh
pnpm package:mac:lite --app "/chemin/Pegolotti ADE.app" \
  --source-commit "$SOURCE_COMMIT" --asar-sha256 "$ASAR_SHA256" \
  --source-identity "$APPLE_DISTRIBUTION_SHA1" --identity "$DEVELOPER_ID_SHA1" \
  --team "$APPLE_TEAM_ID" --build-version 1.4.270 \
  --notary-profile pegolotti-notary --output "$OUTPUT_NOINDEX"
```

La chaîne refuse une application de développement et les preuves d’un autre canal. Elle vérifie la source et sa copie avant toute signature, retire uniquement les profils et les attestations propres à la signature Store, conserve le groupe du sandbox et l’équipe Electron, puis signe tous les composants Developer ID avec hardened runtime et horodatage sécurisé. Elle exige la notarisation, les tickets agrafés et l’acceptation Gatekeeper de l’application et du DMG ; son diagnostic conserve les versions, les preuves et les empreintes des deux archives.

Une Lite installée depuis ce DMG ou ZIP reçoit ses mises à jour manuellement, par remplacement par une nouvelle archive signée. Aucun updater externe n’est ajouté ; les installations provenant de l’App Store restent mises à jour par Apple. Conserver une seule installation de la Lite, avec une seule origine de signature : le passage d’une signature Store à Developer ID peut demander une nouvelle autorisation macOS pour le conteneur et les accès protégés. La normale Direct peut être installée à côté avec son identité et son profil distincts. Ne pas promettre une migration transparente ni déplacer les données sans sauvegarde et validation.

## Identités et signatures

Les identifiants publics existants sont centralisés dans `resources/pegolotti/product.json`. Conserver les identifiants persistants lors d’une évolution d’interface. La coexistence demandée des éditions normale et Lite doit préserver l’identité Apple existante ; ne pas considérer deux noms de fichiers `.app` comme une séparation suffisante de leurs identités, protocoles et profils.

Sur macOS, `resolveDistributionDesktopProduct` dérive l’identité Direct sans modifier le JSON canonique utilisé par les Stores :

| Édition        | Installation locale                    | Bundle ID                  | Protocole              | Profil par défaut                                                                       |
| -------------- | -------------------------------------- | -------------------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| Normale Direct | `/Applications/Pegolotti ADE.app`      | `com.pegolotti.ade.direct` | `pegolotti-ade-direct` | `~/Library/Application Support/Pegolotti ADE`                                           |
| Lite           | `/Applications/Pegolotti ADE Lite.app` | `com.pegolotti.ade`        | `pegolotti-ade`        | `~/Library/Containers/com.pegolotti.ade/Data/Library/Application Support/Pegolotti ADE` |

La normale conserve son ancien répertoire de profil et son `CFBundleName` pour le trousseau. Son nom affiché et son exécutable deviennent `Pegolotti ADE Direct`. Les helpers Electron gardent le préfixe correspondant au `CFBundleName`. Les mises à jour externes de cette nouvelle identité Direct restent désactivées tant qu’aucune chaîne de livraison compatible n’a été validée. La Lite installée est seulement déplacée vers son nom distinct, sans réécriture du bundle signé.

Pour la distribution directe Mac, utiliser un certificat Developer ID Application et la notarisation. Pour Apple Store, utiliser Apple Distribution, Mac Installer Distribution et un profil associé à l’application. La procédure détaillée est dans [PEGOLOTTI-ADE.md](PEGOLOTTI-ADE.md#édition-mac-app-store). Une signature Developer ID ne remplace pas la signature Store.

Pour Microsoft Store, réserver d’abord la fiche dans Partner Center et fournir ces variables au runner :

- `PEGOLOTTI_MS_STORE_IDENTITY_NAME` : `Package/Identity/Name` exact.
- `PEGOLOTTI_MS_STORE_PUBLISHER` : `Package/Identity/Publisher` exact.
- `PEGOLOTTI_MS_STORE_PUBLISHER_DISPLAY_NAME` : nom d’éditeur affiché.

La préparation refuse les valeurs absentes. Aucune identité de démonstration ne doit être publiée. `PEGOLOTTI_MS_STORE_APPLICATION_ID` permet de préciser l’identifiant local de l’application ; sa valeur par défaut est `PegolottiADE`. Le numéro de paquet est `major.minor.patch.0` : Microsoft réserve le dernier composant. `PEGOLOTTI_MS_STORE_VERSION` permet une valeur explicite validée.

Le paquet Windows utilise la cible AppX supportée par electron-builder 26. Les logos du manifeste sont dans `resources/pegolotti/microsoft-store-assets/appx/`. L’installateur NSIS et son superviseur de maintenance ne font pas partie de cette distribution. Microsoft signe et distribue le paquet soumis ; la signature Artifact Signing de l’installateur direct est une chaîne distincte.

Ne conserver aucun certificat privé, jeton ou profil utilisateur dans Git. Les secrets CI et le trousseau du poste de compilation portent les accès de signature.

La détection de destination Codex lit le mode d’authentification avec `getAuthStatus`, sans export de jeton ni rafraîchissement demandé. Elle conserve les métadonnées du fournisseur, de sa configuration et du thread pour identifier la destination autorisée. `account/read` peut aussi attendre une découverte réseau de routage ; ce n’est donc pas le premier choix pour connaître seulement le mode. Ce repli reste disponible uniquement si le fournisseur répond explicitement que `getAuthStatus` est une méthode inconnue (`-32601`), jamais après un refus d’authentification ou un timeout. Un mode OAuth générique ne prouve pas une connexion ChatGPT.

## Valider avant une publication

`pnpm check:distribution` vérifie le typage et les comportements des chaînes de distribution. Exécuter également `pnpm check:changed --base=origin/main --maxWorkers=2` après la dernière modification et avant chaque poussée.

Les workflows Orca hérités restent disponibles dans les sources, mais leurs déclenchements sont désactivés dans ce dépôt. Les workflows actifs Pegolotti valident les contrats de distribution et la qualité des changements, construisent le pilote Windows et préparent le paquet Microsoft Store sur demande.

`pnpm check:distribution-regressions --base=origin/main` compare les mêmes collecteurs structurés sur la base Git et sur toutes les sources candidates, nouveaux fichiers compris. Il refuse toute hausse par fichier et par règle, même dans un fichier déjà endetté. Le worktree de comparaison et l’index temporaires sont nettoyés ; les budgets des contrôles absolus ne sont pas relevés. Ce contrôle est aussi exécuté par la CI Pegolotti.

La CI exécute aussi les contrôles globaux et les contrats métier Pegolotti. Les accès SQL métier passent par un worker, les appels asynchrones doivent être attendus et les autorisations sont revérifiées avant leurs effets. L’organisation et les commandes de maintenance sont décrites dans [PEGOLOTTI-MAINTENANCE.md](PEGOLOTTI-MAINTENANCE.md).

Les baselines héritées restent des plafonds pour le code amont : réussir les contrôles ne signifie pas qu’aucune dette historique ne subsiste dans Orca. Ne pas augmenter ces plafonds ou supprimer des règles pour obtenir un résultat vert. Réduire les lignes devenues inutiles après une correction et conserver les résultats complets des contrôles.

Pour chaque canal, vérifier une installation neuve, une mise à niveau, le redémarrage, la conservation des données et des connexions, une conversation réelle de l’assistant, un import PDF et un export. Les chemins de travail doivent fonctionner dans un simple dossier, sans imposer un dépôt Git.

Pour Apple Store, vérifier aussi les refus du sandbox, la sélection puis la restauration d’un dossier, les accès des processus embarqués et l’absence de téléchargement d’exécutables. Une sonde IPC sans inférence et avec des données métier vides ne remplace pas ces parcours.

La recette de connexion doit partir d’un profil Store neuf, sans copier d’identifiants ni imposer `CODEX_HOME` ou les répertoires XDG. Ajouter un compte depuis les paramètres, revenir à l’assistant, vérifier l’accord de partage explicite et obtenir une première réponse réelle avec un message fictif. Fermer puis rouvrir l’application pour vérifier la conservation du compte et de l’autorisation. Contrôler aussi le retrait du partage et la conservation du brouillon lorsqu’un envoi est bloqué. Les profils préparés pour les captures ne remplacent pas cette recette.

Pour Microsoft Store, vérifier le package sur Windows, ses protocoles et associations, son profil, le daemon, les fichiers externes et la désinstallation ; exécuter le Windows App Certification Kit avant soumission.

Les preuves de recette doivent identifier le commit, le canal, la version, l’architecture et l’empreinte du paquet testé. Les journaux ne doivent pas contenir de secrets ni de documents réels du restaurant.

La recette Apple contrôle aussi le transport principal : relever le dossier temporaire vu par l’application sandboxée, vérifier la découverte et une requête RPC réelle lorsque les chemins dépassent la limite Unix, puis vérifier l’arrêt et le redémarrage. L’absence d’erreur dans le renderer et une réponse textuelle de l’assistant ne prouvent pas que ce service a démarré. Exécuter également une action métier et vérifier son résultat enregistré ; une réponse « test reçu » ne valide pas les outils.

## Publier et maintenir

Pour la distribution depuis le site Pegolotti, référencer les paquets directs des releases GitHub. Les liens de téléchargement publics doivent correspondre à une version et une architecture vérifiées. Le ZIP et les manifests de mise à jour Mac accompagnent le DMG ; Windows direct conserve son installateur signé et son manifeste. Ne jamais remplacer les fichiers d’une release publique.

Apple Store utilise App Store Connect et Microsoft Store utilise Partner Center. Les commandes de compilation ne soumettent ni ne publient une application. Compléter les captures, la confidentialité, l’IA, l’âge, les territoires et les informations de revue dans chaque fiche. Les mises à jour Store passent par une nouvelle soumission du paquet de ce canal.

Un paquet préparé avant une modification des sources ne qualifie pas les sources suivantes. Recompiler et refaire la recette du canal concerné avant sa soumission, en conservant la preuve du commit et du paquet effectivement vérifiés.

Les branches `codex/<sujet>` sont temporaires. Après intégration et validation sur `main`, supprimer celles dont les commits sont déjà intégrés. Les tags gardent la provenance des livraisons. Ne pas maintenir de branche permanente « Windows », « Mac » ou « Lite ».

Après une livraison validée, garder au maximum une application normale et une Lite dans `/Applications`, un seul secours compact par édition dans un dossier `.noindex`, et les paquets utiles identifiés. Supprimer uniquement les sorties reproductibles et les doublons créés pour la livraison ; préserver les profils et les données uniques.

## Compagnons iPhone et Android

Le projet `mobile/` contient les deux clients Pegolotti ADE, identifiés par `com.pegolotti.ade.mobile`. Leur version et les numéros de compilation sont suivis dans `mobile/app.json`. La première version Pegolotti est `1.0.0` ; les deux applications sont gratuites. Le client mobile pilote l'hôte jumelé : ses capacités restent celles de cet hôte, notamment le chat natif et l'absence de terminal interactif sur la Lite locale.

Les workflows `mobile-ios-release.yml` et `mobile-android-release.yml` ciblent le dépôt Syntonomy. Ils ne doivent utiliser aucun identifiant, certificat, compte de test ou service de publication Orca. Les noms techniques `ORCA_*` conservés ne permettent pas de reprendre des clés de l'éditeur amont. Les clés de signature et d'envoi sont propres à Pegolotti ; conserver ces données uniques hors du dépôt et des nettoyages de compilation.

Les paquets et preuves locaux restent sous `.build/pegolotti-mobile-release.noindex/`. Fastlane lit l'identifiant iOS dans `app.json`, produit `PegolottiADE.ipa` et refuse de préparer une version lorsque l'état App Store Connect ne peut pas être vérifié. Une distribution TestFlight externe exige des groupes explicitement nommés dans `PEGOLOTTI_TESTFLIGHT_GROUPS`. Elle reste distincte de la soumission publique `ios submit_app_store_review`, qui demande une version, un build, les métadonnées et les captures validées.

Les destinations de mise à jour sont explicites dans `expo.extra.pegolottiStoreLinks` de `mobile/app.json` : `ios`, `android` et `desktop`. Elles doivent correspondre aux fiches Pegolotti et à leur disponibilité effective avant publication. Le numéro App Store iOS attribué est `6843406226`. L'absence de destination ne doit jamais renvoyer vers une application Orca.

Android produit un AAB signé par la clé d'envoi Pegolotti et un APK destiné aux essais. L'envoi sur le canal interne Google Play est distinct de la promotion `android promote_production`. La vérification d'un APK resigné par Google exige l'empreinte propre à cette application dans `PEGOLOTTI_PLAY_APP_SIGNING_CERT_SHA256` ; aucune empreinte amont ne sert de repli.

Le jumelage mobile conserve le chiffrement, la clé de l'hôte, le périmètre mobile et la révocation. Valider le jumelage, les capacités de l'hôte, l'accès à l'assistant, une réponse réelle sur un message fictif, la reconnexion et la révocation. Une sonde du protocole ne constitue pas une preuve de l'interface native ni d'une réponse du modèle. Les captures utilisent uniquement des profils et documents fictifs possédés par la recette.

Le client peut charger les pages mobiles fournies par le bureau. Une correction de ces pages impose donc de recompiler et de vérifier aussi l'hôte livré, sans modifier inutilement la version du protocole. Pour une connexion hors du réseau local, vérifier un chemin réseau réellement joignable et authentifié ; le relais et le service de notifications Orca ne constituent pas une infrastructure Pegolotti. Un accès LAN ne prouve pas l'accès depuis un réseau mobile extérieur.

Un service de notifications propre se configure avec `PEGOLOTTI_PUSH_GATEWAY_URL` côté hôte. Sans endpoint Pegolotti configuré et validé, le client et l'hôte ne doivent pas annoncer cette capacité ni contacter le service de notifications amont. L'envoi effectif exige aussi les clés et services APNs/FCM du même éditeur ; un nom d'endpoint ne prouve pas leur disponibilité.

Avant la soumission, vérifier les déclarations de confidentialité et de chiffrement, les territoires, les captures natives et les instructions de revue. Ne pas reprendre automatiquement une déclaration d'exemption de chiffrement de l'amont : le jumelage utilise aussi des bibliothèques cryptographiques hors des API du système. La documentation demandée par Apple pour la France et toute approbation obtenue restent liées aux fonctions et à la version effectivement déclarées.

Le menu des conversations mobiles propose un signalement IA intégré. Il transmet uniquement la description saisie et l'extrait facultatif choisi, selon le schéma commun `src/shared/pegolotti-ai-report.ts`. Le destinataire HTTPS est `https://pegolotti-assistance.pegolotti.chatgpt.site/api/mobile/ai-reports` ; l'accusé exige une réponse HTTP 201 contenant une référence UUID. Un délai dépassé ou une erreur ne doivent pas être présentés comme une réception confirmée. Dans la coquille native, le document conserve sa CSP `connect-src 'self'` et passe par le verbe fermé `native.aireport.submit` : seuls la description et l'extrait validés sont transmis, sans URL ni en-têtes libres. Une ancienne coquille qui ne dispose pas de ce droit doit annoncer l'indisponibilité du signalement. Vérifier le formulaire réel dans les applications iOS et Android, ainsi que le contrat HTTPS/CORS du service de réception. Le document servi par l'hôte ne doit pas tenter de contourner sa CSP par un envoi direct.

La réception et la boîte privée des signalements sont hébergées sur le Site d'assistance Syntonomy. Aucun secret d'administration n'est embarqué dans les clients. La clé de gestion reste dans les secrets du service et dans le dossier privé de clés de l'éditeur ; sa conservation n'est pas un cache de compilation. Consulter et traiter les signalements, respecter les demandes de suppression et appliquer la durée de conservation publiée. Une recette ne supprime que ses propres signalements fictifs identifiés.
