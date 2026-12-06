# Hôte isolé pour la revue mobile

Cette recette prépare un hôte à construire et à qualifier ; elle ne fournit aucun déploiement. Les paquets Linux Codex 0.173.0 sont épinglés par SHA-256 dans le Dockerfile.

## Choix de runtime vérifié dans la source

`ORCA_SERVE_RUNTIME=electron` force bien Electron pour la commande `serve`. Cependant, **le mode serve Electron exclut lui aussi les fonctions Pegolotti** : `src/main/index.ts:221` saute les IPC/outils et `:235` le démarrage des assistants ; `startup/runtime-startup/main-process-runtime-service.ts:170` saute les outils métier. Le choix correct pour cette recette est donc le **bureau Electron normal, sans `serve` ni `--serve`**, intégralement dans un Xvfb privé et une session D-Bus du conteneur.

`ORCA_BACKGROUND_LAUNCH=1` et `ORCA_E2E_HEADLESS=1` conservent les fenêtres cachées. Aucun `show`, focus, serveur X du Mac, VNC, XQuartz ou affichage Simulator n'est utilisé. CDP écoute seulement `127.0.0.1:9222` dans le conteneur ; aucun port CDP n'est publié. Le hôte possède ses propres fenêtres fournisseur et moteur navigateur Electron, dont les capacités réelles restent à qualifier.

La base réutilise exactement `config/docker/headless-pairing/Dockerfile.build` : Node **24.22.1**, Debian bookworm et pnpm **12.14.0**. Le modèle Xvfb/D-Bus vient du Dockerfile/lanceur de test adjacent, mais **sans son changement de HOME ni son `--no-sandbox`**. Un utilisateur système UID/GID10001 possède dès la création son HOME neuf dans le volume du conteneur. Aucun HOME du Mac ou de Lima n'est modifié ou monté.

## Préparation et construction

```sh
SOURCE_COMMIT=$(git rev-parse --verify HEAD)
SOURCE_PREFIX=$(printf '%s' "$SOURCE_COMMIT" | cut -c1-12)
RECIPE=config/docker/mobile-review-host
node "$RECIPE/prepare-context.mjs" "$SOURCE_COMMIT"
CONTEXT=".build/pegolotti-review-host.noindex/context-${SOURCE_PREFIX}.noindex"
SOURCE_TREE=$(git rev-parse "$SOURCE_COMMIT^{tree}")
docker build --platform linux/arm64 \
  --file "$CONTEXT/source/config/docker/headless-pairing/Dockerfile.build" \
  --tag pegolotti-review-build-base:node24.22.1-pnpm12.14.0 "$CONTEXT/source"
docker build --platform linux/arm64 --target runtime \
  --file "$CONTEXT/Dockerfile" --build-arg SOURCE_COMMIT="$SOURCE_COMMIT" \
  --build-arg SOURCE_TREE="$SOURCE_TREE" \
  --tag "pegolotti-review-host:${SOURCE_PREFIX}" "$CONTEXT"
```

Exécuter ces commandes depuis le checkout propre du commit final, sur macOS/Linux ou WSL. `SOURCE_COMMIT` conserve son SHA complet pour toute la construction. Utiliser `linux/amd64` uniquement pour cette architecture. Le script refuse un checkout sale ou un SHA différent de HEAD. Il exporte les fichiers de ce commit, puis crée un Git minimal avec le commit original, son arbre racine et les objets de cet arbre : pas de config/remotes/hooks/reflogs/historique Git utilisateur. Aucun fichier non suivi n'est ajouté à l'archive.

Le script refuse un attribut Git `export-ignore` ou `export-subst` actif avant de copier les objets, afin de conserver l'arbre exact sans embarquer indirectement un fichier exclu de l'archive. Le contrôle final du worktree contre l'arbre original refuse aussi une omission ou une substitution ; il ne complète pas l'archive avec des fichiers locaux. L'export limité au commit ne constitue pas un audit des secrets qui auraient déjà été suivis par Git. Vérifier le contenu suivi avant la construction. SHA/arbre/propreté sont recontrôlés avant et après compilation.

La construction produit les bundles CLI/main/preload/renderer/web/mobile, puis reconstruit les modules natifs pour **Electron**. Elle ne construit plus orcad : ce serait un autre produit de recette. Le broker est regroupé en un module Node autonome. Codex officiel 0.173.0 est installé sous `/opt/codex`, contrôlé par SHA-256 et `--version`, puis résolu par PATH ; aucune authentification n'est présente. Le registre de runtimes gérés conserve sa politique : vérifier le moteur réellement sélectionné dans l'interface, pas seulement la présence du binaire.

## Lancement local

```sh
docker volume create "pegolotti-review-state-${SOURCE_PREFIX}"
docker run --detach --init --name pegolotti-review-host \
  --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges \
  --read-only --pids-limit 512 --memory 8g --cpus 4 \
  --tmpfs /tmp:rw,nosuid,nodev,size=536870912 \
  --mount "type=volume,source=pegolotti-review-state-${SOURCE_PREFIX},target=/state" \
  --publish 127.0.0.1:16768:6768 \
  "pegolotti-review-host:${SOURCE_PREFIX}"
```

Seul un volume **neuf** est admis. Il contient HOME du conteneur, profil ADE, compte Codex, configuration et fichiers fictifs. L'image reste non inscriptible sous `/opt`. Aucun sudo, mount de dossier Mac/VM, ancien profil, agent SSH ou socket Docker. Le port16768 reste sur le loopback de la VM Docker ; vérifier aussi les redirections Lima. Le WebSocket desktop est activé par le jumelage normal, il peut être absent au tout premier démarrage.

La combinaison namespaces/seccomp Docker et `no-new-privileges` peut refuser le sandbox Chromium/Codex : constater précisément l'échec. Ne pas ajouter `--no-sandbox`, `--privileged`, seccomp unconfined ou suppression automatique des gardes. `chrome-sandbox` conserve les permissions standard root/4755 dans l'image ; la compatibilité effective dépend du noyau et de la politique du conteneur. Cette étape doit réussir avant toute promesse de navigateur complet.

## Provisionnement normal via CDP isolé

Les opérations se font via `docker exec --user 10001:10001`, avec les dépendances Playwright de l'image, vers `http://127.0.0.1:9222`. Le driver de recette se place dans `/state/qa`, mode `0600`, puis s'exécute dans le conteneur. Aucun port de contrôle distant n'est rendu public. Le viewport reproductible est **1440×1100** ; utiliser des captures CDP des renderers cachés, sans activation.

1. Attendre la vraie page et les services prêts. Vérifier le commit/canal/chemin du profil, l'absence de `--serve` et les fenêtres cachées. Ne pas appeler les handlers privés de provisioning ni modifier les fichiers de réglages.
2. Suivre l'accueil Pegolotti normal pour le profil neuf. Vérifier la liste réelle des assistants après préparation ; pas de copies des assistants ou historiques habituels. Les services/outils métier sont installés par le démarrage desktop normal.
3. Configurer le fournisseur local dédié dans ses réglages normaux. Le modèle est Qwen3-VL servi par Ollama/Metal ; aucune clé de compte personnel ni authentification OAuth n'est importée. Vérifier le runtime, le fournisseur et le modèle effectivement sélectionnés, puis la destination de la conversation précise.
4. Lire le panneau normal de partage IA de cette conversation. Si une autorisation est nécessaire, utiliser son contrôle normal après examen de l'hôte local et du contenu fictif. **Aucun fichier `aiSharing`, booléen d'autorisation injecté ou callback d'accord simulé.**
5. Ouvrir Connexions par la navigation normale et qualifier le jumelage mobile, puis la révocation. Le broker utilise la CLI propriétaire du même profil, jamais une API administrateur publiée.

Chemin de configuration confirmé par lecture de source : Réglages → Général → Mode Expert, puis Agents → bouton **Codex** (état `aria-expanded`) → champs **Arguments** et **Environnement** de `AgentLaunchDefaultsEditor`. Il n'existe pas de formulaire Codex « OpenAI compatible » dédié ; celui de Voice concerne uniquement la transcription. Les arguments de sélection du modèle et de `model_provider/model_providers` sont conservés par le lancement structuré.

**Compatibilité du fournisseur local à vérifier :** si la compilation exige encore `OPENAI_API_KEY` ou un `auth.json` pour un fournisseur local sans authentification, le panneau peut afficher **Connecter un compte** avant l'autorisation. Ne pas créer de faux `auth.json` ni déclarer cette étape réussie. Qualifier la prise en charge du fournisseur local et sa configuration normale. Aucune clé personnelle n'est fournie par cette recette.

Le consentement est donné uniquement sur le renderer de l'hôte local : **Examiner l'autorisation** → région **Partage avec un fournisseur d'IA** → **Autoriser le partage avec ce fournisseur** après lecture de la destination exacte. Le client mobile distant ne peut pas autoriser à la place de l'hôte (`remote-host`). Les captures et le panneau doivent concerner la conversation fictive créée, pas une autorisation globale déduite.

Vérifier cette configuration et le consentement avant le premier appel au modèle. Tester l'adresse effective depuis le conteneur : `127.0.0.1` du Mac, de Lima et du conteneur sont distincts. La passerelle prévue est un reverse SSH VM→proxy loopback du Mac, sans clé API. Ne pas ouvrir le port Ollama sur toutes les interfaces. Aucun endpoint n'est présumé fonctionnel par cette recette.

## Broker et preuves avant exposition

La CLI propriétaire et le socket restent internes. Exemple de lecture non secrète, à lancer seulement sur cette hôte :

```sh
docker exec --user 10001:10001 --workdir /opt/pegolotti pegolotti-review-host \
  node out/cli/index.js status --json
```

Le broker exige sa configuration et son secret Basic privés0600 sous `/state/config`. Il refuse les profils hérités : le lancer dans le même namespace après retrait des seules variables de routage, afin que sa configuration explicite soit la seule autorité :

```sh
docker exec --user 10001:10001 --workdir /opt/pegolotti pegolotti-review-host \
  env -u ORCA_USER_DATA -u ORCA_USER_DATA_PATH -u CODEX_HOME \
  node out/review-broker.mjs --config=/state/config/broker.private.json
```

Le broker rétablit ensuite les chemins explicites de la CLI pour chaque commande. Aucun mot de passe n'est en argv/env. Son HTTP reste sur le loopback du conteneur ; le proxy TLS devra partager ce namespace ou disposer d'un acheminement vérifié. Aucun proxy public, credential reviewer ni certificat n'est créé ici.

Avant « accès complet », prouver depuis deux installations natives : assistants présents, historique fictif, vraie réponse du modèle local, pièces jointes fictives, navigateur réel/capture si proposé, reconnexion après redémarrage, deux offres indépendantes et révocationA sans couperB, signalement avec vrai reçu. Vérifier l'absence de cloud/push/télémétrie Orca et les sorties réseau effectives. La source produit les désactive déjà, cela ne déploie pas un relais externe.

Arrêt normal : `docker stop --time 20 pegolotti-review-host`. Conserver le volume pendant l'examen ; ne pas le supprimer lors des redémarrages. Après retrait explicite de cet environnement seulement, supprimer ses propres conteneur/volume/images, jamais le profil habituel.
