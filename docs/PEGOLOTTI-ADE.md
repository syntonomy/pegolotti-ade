# Pegolotti ADE

Pegolotti ADE est un fork direct d’Orca basé sur le tag `v1.4.265` (`2b6c55665fd513b1a9271b390122f1327c0c8004`). Les agents, les conversations et les automatisations emploient les mécanismes natifs du fork. Le code métier, les écrans, les extensions et leur registre se développent et s’exécutent dans cette même application.

Le [parcours Pegolotti](PEGOLOTTI-PARCOURS.md) est la spécification de référence : de l’ajout d’un fournisseur à Mon magasin, il indique pour chaque étape qui agit, avec quelle preuve et quel geste reste au propriétaire.

## Navigation de bureau

Le bureau ouvre la conversation native d’**Assistant Pegolotti**, l’assistant généraliste préparé au démarrage. Le chat prépare Codex en arrière-plan et propose la connexion à ChatGPT si nécessaire. Les onglets de conversation donnent accès aux échanges et permettent d’en commencer un nouveau. **Assistants** permet de créer un assistant personnalisé avec un nom et une consigne métier. **Vue d’ensemble**, première entrée du menu, montre ce qu’on attend du propriétaire, ce qui bloque ou se relance, ce qui tourne et le compte IA utilisé, avec le bouton pour en changer. **Connexions** affiche les états des fournisseurs connectés, de l’assistant et des modules.

**Mission** désigne un sujet de travail du restaurant, par exemple comparer des offres pour la carte d’hiver. Le restaurateur renseigne un nom et éventuellement un objectif. ADE crée l’espace dossier natif qui contient les fichiers de cette mission et propose d’en parler à l’assistant. Un groupe de projets natif **Missions Pegolotti** rassemble ces espaces en mode Expert. Les connexions fournisseurs et les relevés restent attachés au profil du restaurant et sont lisibles par les assistants auxquels l’utilisateur accorde l’accès.

**Paramètres → Mode Expert** affiche les réglages techniques dans les mêmes écrans de conversation, d’assistants, d’espaces de travail et d’extensions. Le choix est mémorisé par profil. Les deux modes utilisent les mêmes relevés, agents, dossiers et conversations.

**Automatisations** ouvre le suivi des fournisseurs connectés. Chaque carte affiche les collectes manuelles ou planifiées, les prochaines échéances et les résultats. En mode Expert, **Automatisations d’agents** donne accès à l’éditeur et à l’historique natifs. Le suivi fournisseur reste actif tant que l’application tourne.

## Démarrer la démonstration

Avec Node.js 24 et Corepack, installer les versions verrouillées et lancer le bureau. Les prérequis natifs propres à chaque plateforme sont décrits dans le [guide de développement Orca](development.md).

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm dev --worktree-profile
```

Le profil de développement est propre à ce checkout. À l’accueil, choisir **Explorer la démo**, puis **Relever maintenant** sur les fournisseurs fictifs. Un deuxième relevé affiche des écarts de prix et les factures déjà importées restent uniques. Le PDF s’ouvre depuis sa ligne. La surveillance s’active par fournisseur et conserve sa prochaine échéance.

Sous Windows, après une compilation locale, cette commande ouvre directement le bureau avec un profil de développement dédié.

```powershell
$env:ORCA_DEV_USER_DATA_PATH = Join-Path $env:LOCALAPPDATA 'PegolottiADE\dev-profile'
& .\node_modules\electron\dist\electron.exe .
```

Les fournisseurs de démonstration et leurs PDF sont fictifs. Un fournisseur réel utilise son portail et possède sa propre connexion. Les sources restent disponibles pour le développement ; les versions signées publiées sont accessibles dans les releases Pegolotti.

### Extensions métier

Les modules officiels livrés avec ADE sont installés au démarrage sur le profil actif. **Extensions**, dans la barre latérale, affiche leur état et ouvre leur écran. Une extension désactivée disparaît de la navigation métier et reste réactivable sur cette page. Le **Mode Expert** donne aussi accès au catalogue technique d’Orca.

## Responsabilités

| Composant              | Responsabilité                                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orca                   | Cycle de vie des espaces de travail et des conversations, sessions Codex, historique et approbations.                                                      |
| Écran Fournisseurs     | Afficher l’état des collectes, les variations, les PDF et l’accès à l’agent de chaque fournisseur.                                                         |
| Service fournisseurs   | Valider les commandes, lancer une seule collecte active par fournisseur, planifier la surveillance et enregistrer les résultats dans SQLite.               |
| Adaptateur fournisseur | Produire un résultat structuré en suivant le mode d’accès du fournisseur. Les adaptateurs de démonstration suivent le même point d’entrée que la collecte. |

Le code métier vit dans `src/main/pegolotti`. Le bureau appelle les opérations autorisées via le pont dans `src/main/startup/pegolotti-ipc.ts`. SQLite et les PDF sont dans le dossier Pegolotti ADE du profil Orca actif. Les agents natifs sont ouverts via `src/renderer/src/lib/pegolotti-supplier-agents.ts`.

## Connecteurs réels

Les fournisseurs réels du restaurant sont connectés par l’**Agent Connecteurs**, qui crée un connecteur natif pour chaque portail selon [CONNECTOR-WORKFLOW.md](CONNECTOR-WORKFLOW.md). Les adaptateurs existent par plateforme et sont choisis par détection : Odoo, PrestaShop, Easy CMD, ou un connecteur déclaratif pour un portail sur mesure. Ce qui est propre à un fournisseur (routes, extraction, format des factures, conditions de livraison) vient de ce que l’agent observe et déclare dans le manifeste du connecteur ; le moteur ne contient aucun nom ni règle d’un fournisseur. La collecte, la persistance, les reprises et la validation restent communes.

L’agent observe le portail authentifié, déclare le manifeste, le teste sur une recette fictive puis sur le portail, et ADE l’active. Une réponse devenue illisible ouvre une réparation limitée au format concerné ; une facture illisible ouvre une réparation de son `invoiceLayout` à partir des factures déjà enregistrées. Un connecteur actif sans conditions de livraison déclarées reçoit un rattrapage automatique lorsque ses pages informatives en publient ; ces réparations limitées gardent le panier déjà validé et n’écrivent jamais dans le panier réel.

À l’activation d’un connecteur, Pegolotti lance le premier import et crée deux automatisations activées : un relevé quotidien du catalogue et un relevé des promotions. Un relevé en échec est retenté dans l’heure.

| Agent                              | Rôle                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------ |
| Agent Connecteurs                  | Crée ou répare le connecteur d’un portail fournisseur.                                     |
| Agent Connexions fournisseurs      | Accompagne la connexion d’un fournisseur et le premier import.                             |
| Agent Fournisseurs                 | Suit les relevés des fournisseurs et les relance à la demande.                             |
| Agent Commandes                    | Retrouve les commandes ; reprend celles d’un nouveau fournisseur après son premier import. |
| Agent Factures                     | Retrouve les factures ; prend le relais après les commandes d’un nouveau fournisseur.      |
| Agent Produits                     | Unifie les articles de Mon magasin et relie leurs références entre fournisseurs.           |
| Agent Achats                       | Calcule et explique la répartition d’une préparation entre fournisseurs.                   |
| Agent Conditions                   | Traduit les conditions d’achat du restaurant en règles pour le calcul des paniers.         |
| Agent Veille                       | Explique les variations de prix et les relevés des promotions.                             |
| Suivi des prix fournisseurs        | Consulte et explique les variations de prix des fournisseurs autorisés.                    |
| Agent Recettes, Stocks, Trésorerie | Carte et fiches techniques, stock, budget.                                                 |

Les modèles sont dans `src/shared/bots/bot-template-catalog/pegolotti.ts`. Leurs outils sont réservés aux agents locaux créés depuis ces modèles ; un agent existant peut recevoir ou perdre un accès explicitement depuis **Agents**.

Un raccord réel doit distinguer le fournisseur, le compte ou établissement et la référence exacte du produit. Chaque prix porte la date, la devise, le conditionnement, la base HT/TTC lorsqu’elle est connue et la source. Une facture conserve son identifiant fournisseur et le PDF source. Une connexion expirée suspend la collecte et l’opérateur reprend la session.

### Connexion d’un fournisseur

Après la création du connecteur, s’identifier dans le portail depuis la carte du fournisseur. Pegolotti ferme seul la fenêtre du fournisseur dès qu’une page connectée suit le formulaire (une fenêtre déjà connectée reste ouverte jusqu’à sa fermeture), vérifie le compte et lance le premier relevé. La carte donne ensuite accès aux prix, aux PDF et au relevé quotidien. Le suivi se suspend si le compte doit être revérifié puis reprend après vérification.

Lorsqu’un prix change entre deux relevés comparables, l’icône Pegolotti de la ligne ouvre le chat de l’Agent Veille avec une question préparée à partir des deux relevés. L’utilisateur choisit quand l’envoyer.

Le compte est lié au profil ADE au premier contrôle réussi. La session Chromium est isolée par profil et stocke les cookies. Les lectures utilisent les routes observées du catalogue et des factures, vérifient le compte avant chaque collecte et conservent uniquement les PDF téléchargés et les données structurées. Les liens enregistrés ne comportent pas de jeton. Le connecteur exécute des lectures HTTPS en GET. Le catalogue utilise l’identifiant technique publié par le portail et le prix affiché, avec la mention HT ou TTC lorsqu’elle est explicite. Un montant de facture inconnu reste inconnu. Le solde à payer ne sert pas à déterminer le total.

Les relevés sont bornés en pages de prix et de factures. Les téléchargements PDF suivent la cadence du fournisseur. Les factures déjà téléchargées sont reconnues par leur identifiant fournisseur.

## Catalogue et panier fournisseur

**Catalogue** suit les pages et fiches publiées pour le compte connecté. Chaque lot conserve le dernier point de reprise. Un import partiel garde les fiches du relevé précédent. Les attributs, le conditionnement, le régime fiscal, les variantes et la disponibilité proviennent des informations publiées par le fournisseur.

Un connecteur peut exposer le panier du portail, l’ajout d’une référence, le retrait et la modification de la quantité. Le remplacement d’une variante est proposé si le connecteur sait confirmer cette opération. Depuis l’Assistant Pegolotti, la carte affiche le changement proposé avant son application. L’état affiché ensuite provient du panier fournisseur.

Les opérations panier d’un fournisseur sont celles que sa sonde réversible a prouvées ; sa fiche les affiche. Le produit et la variante sont sélectionnés avant l’ajout. Lorsque le portail rattache le catalogue à un magasin ou à un mode de retrait, ce périmètre accompagne les prix. Un panier reste indisponible dans Pegolotti tant que le parcours de commande du compte reste à vérifier.

## Compagnon web

Dans **Connexions → Compagnon web**, choisissez **Générer le lien de jumelage** puis **Ouvrir dans le navigateur** pour utiliser le serveur local du bureau. Le compagnon donne accès à l’Assistant, aux prix et PDF des fournisseurs, ainsi qu’aux commandes et références du catalogue déjà enregistrées sur ce bureau. Les vues **Commandes** et **Catalogue** permettent de filtrer par fournisseur. Le poste doit rester allumé avec Pegolotti ADE ouvert.

Pour jumeler un autre appareil, définissez `PEGOLOTTI_WEB_HTTPS_ORIGIN` au lancement avec une origine HTTPS joignable depuis cet appareil. Cette origine possède un certificat reconnu par le navigateur. L’installation HTTPS achemine la page `/pegolotti`, ses ressources statiques et le WebSocket `/pegolotti-rpc` vers le serveur Orca sur la boucle locale du poste, en conservant le chemin et les paramètres de la mise à niveau WebSocket. Le bouton **Pour un autre appareil** génère alors un lien et un QR code. Chaque jumelage utilise une clé d’appareil et peut être révoqué dans **Connexions**.

## Stocks et Trésorerie

Les comptages de Stocks, les capacités de stockage et les montants déclarés dans Trésorerie sont enregistrés dans le profil ADE actif. Un profil neuf commence avec un inventaire et un budget à renseigner. La préparation de commande lit directement les réglages disponibles dans ce profil au moment du calcul.

## Carte du restaurant

Dans **Carte et recettes → Ma carte**, colle le lien public Uber Eats ou Deliveroo dans **Importer une carte**. ADE utilise le connecteur de la plateforme et présente un aperçu avant **Enregistrer la carte**. Si le connecteur échoue, l’Agent Recettes ouvre le diagnostic dans le chat avec les instructions de la plateforme. Il peut présenter les éléments retrouvés dans les sources publiques et signaler si le connecteur doit être corrigé.

## WhatsApp personnel

Dans **Connexions → WhatsApp → Compte personnel**, choisissez **Jumeler mon compte WhatsApp**. Scannez le QR code depuis **WhatsApp → Appareils connectés → Connecter un appareil**. Ouvrez ensuite votre conversation avec vous-même et envoyez un message. L’Assistant Pegolotti répond dans le même fil tant que l’application est ouverte.

Le jumelage QR, la reconnexion et le filtrage du chat personnel reprennent le mécanisme du [pont WhatsApp de Hermes](https://github.com/NousResearch/hermes-agent/blob/f681186ea35e212c575a13d056ef241bfabe6190/scripts/whatsapp-bridge/bridge.js), sous licence MIT. ADE intègre ses bibliothèques Baileys et pino et conserve la session dans le coffre système du profil actif. Le mode **API Agents** dispose de son propre onglet et de sa propre session. Le parcours personnel traite les messages texte. Si WhatsApp exige la vérification par clé d’accès, ADE affiche cet état.

## Logs et maintenance

**Logs** affiche les événements du profil courant. Les répétitions d’un même diagnostic sont regroupées par version, fournisseur et opération. Une entrée peut ouvrir la connexion, le catalogue ou les factures associés. Le diagnostic enregistré contient des codes structurés et des identifiants internes de relevé.

En **Mode Expert**, ouvrir **Logs → Coordination de maintenance** et choisir une conversation Codex dédiée dans un espace Git de Pegolotti ADE. Les défauts à diagnostiquer ouvrent une tâche native à la demande. Cocher **Ouvrir automatiquement les tâches de maintenance** fait aussi reprendre les incidents éligibles après redémarrage. La tâche apparaît dans le journal dès son enregistrement dans l’orchestration.

**Démarrer l’Agent développeur** prépare un espace Git isolé depuis le commit de la version concernée. Le projet doit disposer d’un commit source Pegolotti ADE. **Examiner le correctif** vérifie ensuite le commit livré et sa provenance. Les tests de livraison et l’installation relèvent de la chaîne de publication Windows.

La distribution utilise une identité et un dépôt de mises à jour Pegolotti ADE propres. La surveillance lorsque l’application est fermée nécessitera un processus planifié avec la même isolation par compte.

## Installateur Windows pilote

Utiliser une copie de travail dédiée sous Windows. La compilation écrit dans `out` de cette copie. Préparer la [chaîne de développement Windows](development.md#prerequisites) et Rust pour les lanceurs natifs. Installer ensuite les dépendances du dépôt et celles du projet mobile, puis réserver un nouveau dossier de sortie pour l’installateur.

```powershell
pnpm install --frozen-lockfile
pnpm --dir mobile install --frozen-lockfile
pnpm build:win --config.directories.output=.build/pegolotti-windows-pilot
```

`build:win` prépare le bureau, les lanceurs natifs et les dépendances Electron. Pour emballer des sorties déjà prêtes dans cette même copie, utiliser `pnpm package:win --config.directories.output=.build/pegolotti-windows-pilot`. Le paquet local cible l’installateur NSIS Pegolotti, avec signature et publication désactivées pour cette commande.

### Recette de migration

1. Recetter l’installateur sur un Windows pilote avec un profil neuf. Vérifier le démarrage et la coexistence avec Orca, y compris les raccourcis et associations de fichiers.
2. Faire une sauvegarde du profil `%LOCALAPPDATA%\PegolottiADE\dev-profile` après l’arrêt complet de l’ancien bureau et de ses services. Recetter une copie sous le même compte Windows et vérifier les connexions qui utilisent les secrets de ce compte. Isoler la recette des collectes en production.
3. Ouvrir le bureau installé avec `--user-data-dir=<chemin absolu de la copie>` pour la recette. Vérifier les comptes et échéances, les PDF et commandes, les conversations, les extensions, les appareils jumelés et les points de reprise. Tester un deuxième lancement sur la même copie.
4. Recetter une mise à niveau et un retour à la sauvegarde sur cette copie. Le profil par défaut de l’installation Windows est `%APPDATA%\Pegolotti ADE`. L’adoption des données doit s’effectuer avec un seul bureau pour le profil choisi, après vérification de la sauvegarde et du comportement de reprise.

La distribution avec mises à jour nécessite une signature Windows et un canal de publication Pegolotti avec des métadonnées de version. L’installateur pilote sert à valider la migration et la compatibilité de la version précédente avant d’activer ce canal.

## Compilation et signature Windows avec GitHub Actions

Le [guide de distribution](DISTRIBUTION.md) définit les trois canaux et leurs mises à jour.

Le workflow **Pegolotti Windows build** utilise un runner Windows x64 avec la chaîne native du projet. Une poussée sur `main` touchant les sources du bureau lance la compilation d’un installateur pilote non signé. Le résultat reste un artefact privé du run, accompagné de son SHA256 et d’un reçu qui indique le commit source et le statut de signature. Le workflow ne publie aucune release ni application dans le Store.

La signature de diffusion utilise Microsoft Artifact Signing et une identité publique validée pour Syntonomy. Configurer les variables du dépôt `PEGOLOTTI_WINDOWS_SIGNING_ENDPOINT`, `PEGOLOTTI_WINDOWS_SIGNING_ACCOUNT`, `PEGOLOTTI_WINDOWS_SIGNING_PROFILE` et `PEGOLOTTI_WINDOWS_PUBLISHER` avec les valeurs du compte Azure ; l’éditeur doit correspondre exactement au nom légal validé. Les secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` et `AZURE_SUBSCRIPTION_ID` identifient l’abonnement et une application Entra ayant le rôle **Artifact Signing Certificate Profile Signer**, limité au profil concerné. Configurer sa fédération OIDC pour le dépôt `syntonomy/pegolotti-ade` et la seule branche de livraison autorisée. Le workflow utilise `azure/login` pour ouvrir une session temporaire et ne nécessite aucun secret client permanent.

Le mode `PEGOLOTTI_WINDOWS_SIGNING_AUTH=azure-cli` vérifie que la session Azure CLI utilise l’abonnement, le locataire et l’application configurés avant de signer. Le mode historique `client-secret`, choisi par défaut hors du workflow, reste disponible avec `AZURE_CLIENT_SECRET`. La connexion Azure et la signature du workflow sont réservées au lancement manuel signé ; le job commun dispose de la permission de demander un jeton OIDC, donc la fédération Entra doit rester limitée à la référence de livraison approuvée.

Sur Windows, `pnpm verify:windows-release-env` vérifie la présence de cette configuration avant `pnpm build:win:release`. Le paquet signé couvre l’application, les DLL, les modules natifs et les exécutables de l’installation. Le parcours pilote `pnpm build:win` reste disponible pour la recette. Dans GitHub Actions, le mode signé doit être choisi explicitement lors d’un lancement manuel ; aucune signature ne s’exécute lors d’une simple poussée. Le lancement manuel nécessite que le workflow existe aussi sur la branche par défaut du dépôt.

L’artefact signé contient l’installateur, son blockmap, `latest.yml`, le reçu de compilation, le SHA256 et `win-unpacked/resources/app-update.yml`. Le workflow vérifie les signatures, l’éditeur, la version, les tailles et les SHA512 avant de déposer cet ensemble. L’artefact pilote non signé contient uniquement l’installateur et ses preuves de compilation ; aucun manifeste de mise à jour n’y est joint. Aucun de ces modes ne publie automatiquement une release GitHub.

Pour publier dans le Microsoft Store, créer un [compte développeur entreprise](https://storedeveloper.microsoft.com/) au nom de Syntonomy et faire vérifier la société. Le canal Microsoft Store utilise un paquet AppX avec mises à jour natives du Store. Les identifiants Package/Identity/Name et Package/Identity/Publisher viennent exclusivement de la fiche Partner Center. Le parcours de préparation est `pnpm prepare:win:store`, puis `pnpm build:win:store` sur Windows. La création du compte Store et la signature Artifact Signing sont deux démarches distinctes. Les validations de compte, la signature réelle et la soumission au Store restent nécessaires avant diffusion publique.

## Distribution macOS signée

La diffusion sur un autre Mac utilise un certificat **Developer ID Application** et une notarisation Apple. Une signature locale ne remplace pas ces deux étapes. Pour une signature au nom de Syntonomy, inscrire la société au [programme Apple Developer](https://developer.apple.com/programs/enroll/) en tant qu’organisation avec sa raison sociale et son numéro D‑U‑N‑S. Apple vérifie l’organisation avant le paiement et l’activation de l’adhésion.

Après activation, créer le certificat Developer ID Application depuis le compte Apple ou Xcode et l’installer avec sa clé privée dans le trousseau du Mac de compilation. Vérifier sa disponibilité avec `security find-identity -v -p codesigning`. Le Team ID doit être celui de l’organisation inscrite ; les composants macOS sont signés et vérifiés avec cette équipe.

Enregistrer les accès de notarisation dans le trousseau avec la commande interactive suivante. Les identifiants Apple et le mot de passe spécifique à l’application sont saisis directement dans le terminal, sans les enregistrer dans le dépôt.

```bash
xcrun notarytool store-credentials "pegolotti-notary"
```

Préparer les [outils de compilation macOS](development.md#prerequisites), puis construire le DMG Apple Silicon :

```bash
pnpm install --frozen-lockfile
pnpm -C mobile install --frozen-lockfile
export APPLE_TEAM_ID="VOTRE_TEAM_ID"
export APPLE_KEYCHAIN_PROFILE="pegolotti-notary"
ORCA_BACKGROUND_LAUNCH=1 pnpm build:mac:release --arm64 --publish never
```

Le certificat installé dans le trousseau permet de compiler sans export `.p12`. Une compilation CI peut continuer à utiliser `CSC_LINK` et `CSC_KEY_PASSWORD`, avec `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` et `APPLE_TEAM_ID` pour la notarisation. `APPLE_KEYCHAIN` permet de préciser un trousseau de notarisation distinct. La commande construit explicitement les cibles DMG et ZIP. Pour construire les deux architectures, installer d’abord leurs dépendances avec `pnpm install:release` et remplacer `--arm64` par `--x64 --arm64` ; chaque architecture de diffusion doit pouvoir exécuter son contrôle natif sur le Mac de compilation.

Avant diffusion, contrôler l’application produite :

```bash
codesign --verify --deep --strict "dist/mac-arm64/Pegolotti ADE.app"
xcrun stapler validate "dist/mac-arm64/Pegolotti ADE.app"
spctl --assess --type execute --verbose "dist/mac-arm64/Pegolotti ADE.app"
```

La notarisation et l’agrafage du ticket doivent être terminés avant la création du ZIP et du DMG définitifs. Un DMG extérieur non signé peut contenir l’application signée et notariée ; un DMG signé doit aussi disposer de sa propre notarisation. Le validateur ouvre les deux conteneurs et contrôle les applications qu’ils contiennent.

## Mises à jour et publication GitHub

Le dépôt public `syntonomy/pegolotti-ade`, déclaré dans `resources/pegolotti/product.json`, fournit les mises à jour Pegolotti. La compilation inclut `app-update.yml` dans les ressources signées. `--publish never` produit les manifests et les paquets sans les envoyer à GitHub. Les jetons de publication restent dans l’environnement de la commande ou dans la session GitHub CLI ; ils ne sont pas inclus dans l’application.

La version **1.4.266** installe ce canal pour la première fois. Les versions antérieures qui ne contiennent pas `app-update.yml` nécessitent une installation manuelle de cette version. Publier des fichiers sur GitHub ne leur ajoute pas de canal. Les mises à jour suivantes utilisent une version sémantique strictement supérieure, par exemple `1.4.267`, et un tag source correspondant, `v1.4.267`. Ne pas remplacer les fichiers d’une release déjà publiée pour corriger une version.

Sur macOS, publier ensemble le ZIP de mise à jour, le DMG d’installation, leurs blockmaps et `latest-mac.yml`. L’application contenue dans le ZIP et le DMG doit avoir la même signature pour chaque architecture. Après la création définitive des conteneurs, appliquer le plancher macOS au manifeste puis vérifier l’ensemble sur le Mac de compilation :

```bash
node config/scripts/desktop-distribution/macos/gate-mac-update-manifests.mjs .build/pegolotti-release
APPLE_TEAM_ID="VOTRE_TEAM_ID" pnpm verify:pegolotti-release --dir .build/pegolotti-release --version 1.4.266
```

Sur Windows, conserver l’installateur signé, son blockmap, `latest.yml` et `win-unpacked/resources/app-update.yml` dans le même dossier de livraison, puis lancer `pnpm verify:pegolotti-release --dir dist --version 1.4.266` sur Windows avec `PEGOLOTTI_WINDOWS_PUBLISHER` défini. La vérification contrôle Authenticode et exige l’éditeur légal attendu dans l’installateur et dans la configuration du client. L’installateur pilote non signé ne peut pas alimenter le canal.

La publication nécessite [GitHub CLI](https://cli.github.com/) authentifié avec `gh auth login`, ou un jeton `GH_TOKEN` / `GITHUB_TOKEN` fourni uniquement à la commande avec la permission d’écrire les contenus du dépôt. Le commit de livraison doit être celui de la copie de travail et disposer d’un tag déjà poussé. Les fichiers source suivis par Git doivent être propres et tous les nouveaux fichiers de livraison doivent avoir été commités ; la vérification locale reste possible avant le commit. Après la recette, préparer le brouillon :

```bash
pnpm publish:pegolotti-release --dir .build/pegolotti-release --version 1.4.266 --draft
```

La commande revalide les fichiers et les signatures natives, crée ou reprend le brouillon du tag exact, envoie seulement les fichiers référencés par les manifests et leurs blockmaps, puis compare les tailles et SHA256 retournés par GitHub. Elle refuse les fichiers supplémentaires dans le brouillon et les releases déjà publiques. Relancer la même commande sans `--draft` publie le brouillon après ces contrôles. Une sortie macOS seule est acceptée ; les fichiers Windows nécessitent une validation sur Windows. Une publication regroupant plusieurs plateformes doit conserver les validations natives de chacune avant son ouverture au public.

La chaîne de publication Pegolotti accepte uniquement les versions stables `x.y.z`. Elle refuse les préversions `alpha`, `beta` et `rc`, ainsi que les suffixes `+metadata`. Le canal stable utilise `latest-mac.yml` / `latest.yml` et une release publique sans indicateur prerelease. Les brouillons restent invisibles aux applications. Le fonctionnement du canal et l’obligation du ZIP macOS sont décrits dans la [documentation electron-builder 26](https://www.electron.build/v26/docs/features/auto-update/).

## Édition Mac App Store

L’édition Store conserve les fonctions métier et les assistants natifs Pegolotti, sans contrôle des autres applications du Mac. Elle utilise Electron MAS, des entitlements App Sandbox séparés, Codex et Node embarqués et un plancher macOS 15.0, défini dans `config/scripts/desktop-distribution/macos/mac-app-store-minimum-os.cjs`. Les autres moteurs et les extensions exécutables externes ne sont pas téléchargés ; les extensions intégrées restent disponibles et les mises à jour passent par le Store. Le sandbox refuse les terminaux interactifs : les assistants utilisent le protocole natif Codex sur leurs flux standard. Les fichiers choisis par l’utilisateur utilisent des bookmarks persistants ; les exports limitent leurs écritures au fichier explicitement sélectionné.

L’assistant local garde les outils métier et la lecture d’images accessibles au sandbox Apple. Il ne dispose pas de shell, de runner de code, de patch générique de fichiers ni de sous-agents natifs Codex. Ces limites restent actives après une reprise ou un changement de modèle et ne transforment pas le mode Demander en accès complet. Les assistants d’un hôte distant conservent les capacités de cet hôte.

Dans cette édition, les outils MCP locaux se connectent par URL HTTP(S). Une commande stdio ou une commande auxiliaire d’en-têtes n’est pas disponible, même en mode expert ; elle peut être utilisée sur un hôte distant. Les outils métier intégrés et les plugins métier Pegolotti restent disponibles.

Les fournisseurs de modèles qui lancent un programme local pour s’authentifier, dont les fournisseurs Codex natifs GCP et Amazon Bedrock, nécessitent un hôte distant. Un endpoint HTTP compatible sans ce programme reste utilisable localement. Les connexions Google des modules métier suivent leur parcours habituel.

Les adaptations et tests de code ne remplacent pas une recette dans un vrai sandbox Apple. Aucun paquet ne doit être présenté comme prêt à publier avant cette validation. La version installée par DMG et son profil restent indépendants de cette préparation. Le conteneur Store ne récupère pas automatiquement leurs données : une migration nécessite une sélection explicite du dossier par l’utilisateur.

Le contrôle de préparation est en lecture seule et ne crée aucune application :

```bash
APPLE_TEAM_ID=LVSUKMHV87 pnpm prepare:mac:store --development
```

La recette locale nécessite un certificat **Apple Development**, sa clé privée et un profil macOS de développement incluant ce Mac. Sur Apple silicon, enregistrer le **Provisioning UDID**, et non le Hardware UUID. Définir `PEGOLOTTI_MAS_PROVISIONING_PROFILE` avec ce profil, puis :

```bash
APPLE_TEAM_ID=LVSUKMHV87 pnpm build:mac:store --development
```

La commande refuse de créer des compilations ou des copies si la signature ou les moteurs sont invalides. Elle utilise une seule sortie `.build/pegolotti-mas.noindex`, nettoie ses entrées temporaires et ne remplace jamais l’application installée. Une sortie déjà présente doit être validée puis nettoyée avant de recommencer. Les preuves SHA256 des entrées main, preload, renderer et CLI empêchent de réutiliser accidentellement du JavaScript de distribution directe.

Pour une distribution, utiliser un certificat **Apple Distribution**, un certificat **Mac Installer Distribution**, leurs clés privées et un profil Mac App Store pour `com.pegolotti.ade`, puis relancer les mêmes commandes sans `--development`. Le certificat Developer ID du DMG ne convient pas à ce parcours. Les commandes ne publient rien ; l’envoi à App Store Connect s’effectue ensuite avec Transporter.

La recette doit couvrir un redémarrage, la sélection puis la restauration d’un dossier, l’import d’une facture PDF, un export remplaçant un fichier, la connexion de l’assistant et une action métier utilisant ses outils intégrés. Vérifier le refus explicite des terminaux interactifs et l’absence de téléchargement d’exécutables ou de contrôle du bureau. Les essais natifs doivent aussi confirmer le refus d’accès à un fichier extérieur au sandbox, son héritage par Node et le fonctionnement de la CLI sur le socket privé autorisé. Une sonde IPC hors écran ne certifie pas à elle seule toutes les fonctions métier ni les dialogues de sélection macOS.

La fiche initiale [Pegolotti ADE dans App Store Connect](https://appstoreconnect.apple.com/apps/6842300087/distribution) est configurée en français avec un tarif gratuit. Les pages [d’assistance](https://pegolotti-assistance.pegolotti.chatgpt.site/support/) et [de confidentialité](https://pegolotti-assistance.pegolotti.chatgpt.site/confidentialite/) sont publiées et leurs adresses enregistrées dans la fiche. Avant soumission, compléter les captures de cette édition, la classification d’âge, les coordonnées de vérification, les territoires et les déclarations de données. Ces déclarations doivent tenir compte des informations envoyées aux fournisseurs d’assistants lors des actions autorisées ; ne pas déclarer « aucune donnée collectée » par défaut. Références : [règles Apple](https://developer.apple.com/app-store/review/guidelines/), [guide MAS Electron](https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide/), [enregistrement d’un appareil](https://developer.apple.com/help/account/devices/register-a-single-device/).
