# Hôte isolé pour la revue mobile

Cette recette construit le bureau Linux complet avec un profil fictif distinct. Elle ne constitue pas un accès reviewers déjà qualifié. Codex 0.173.0 est épinglé par SHA-256 dans le Dockerfile.

## Runtime et validations réellement effectuées

Lancer **Electron normal, sans `serve` ni `--serve`**, sous Xvfb privé et D-Bus. Le mode serve Electron saute les IPC et le démarrage des assistants Pegolotti. `ORCA_BACKGROUND_LAUNCH=1` et `ORCA_E2E_HEADLESS=1` conservent les fenêtres cachées. Aucun affichage du Mac, VNC, XQuartz, activation ou focus ; viewport reproductible : **1440×1100**.

Le 6 décembre 2026, l'image issue de `c8cb00411f61` a été construite, puis le conteneur strict a réellement échoué au sandbox dans Lima 2.3.0 / Ubuntu 26.04 / Docker 29.1.3 : sortie 133, helper setuid empêché et namespace refusé par `EPERM`. Le repli natif dans cette même VM a ensuite démarré avec le sandbox Chromium standard : renderer avec `--enable-sandbox`, `Seccomp=2`, `NoNewPrivs=1`, capacités effectives nulles et UID 10001. AppArmor et les sysctl sont restés actifs.

Le repli a révélé le helper provider-exec absent de l'image finale et le binaire agent-browser non exécutable après pnpm. Le Dockerfile les corrige maintenant. L'étape native ARM64 équivalente a été exécutée et vérifiée ; **l'image complète avec ces corrections n'a pas encore été reconstruite ni qualifiée**. Aucune construction AMD64 complète n'est déduite de la recette commune.

## Construction du commit exact

La base réutilise `config/docker/headless-pairing/Dockerfile.build` : Node **24.22.1**, Debian bookworm et pnpm **12.14.0**. La construction observée a nécessité une VM temporairement portée à **12 GiB et 4 CPU** ; la configuration initiale de 6 GiB ne prouve pas une compilation réussie.

```sh
SOURCE_COMMIT=$(git rev-parse --verify HEAD)
SOURCE_PREFIX=$(printf '%s' "$SOURCE_COMMIT" | cut -c1-12)
SOURCE_TREE=$(git rev-parse "$SOURCE_COMMIT^{tree}")
REVIEW_TARGET_ARCH=arm64
RECIPE=config/docker/mobile-review-host
node "$RECIPE/prepare-context.mjs" "$SOURCE_COMMIT"
CONTEXT=".build/pegolotti-review-host.noindex/context-${SOURCE_PREFIX}.noindex"
docker build --platform "linux/${REVIEW_TARGET_ARCH}" \
  --file "$CONTEXT/source/config/docker/headless-pairing/Dockerfile.build" \
  --tag pegolotti-review-build-base:node24.22.1-pnpm12.14.0 "$CONTEXT/source"
docker build --platform "linux/${REVIEW_TARGET_ARCH}" --target runtime \
  --file "$CONTEXT/Dockerfile" --build-arg TARGETARCH="$REVIEW_TARGET_ARCH" \
  --build-arg SOURCE_COMMIT="$SOURCE_COMMIT" --build-arg SOURCE_TREE="$SOURCE_TREE" \
  --tag "pegolotti-review-host:${SOURCE_PREFIX}" "$CONTEXT"
```

Exécuter depuis le checkout propre du commit final, sur macOS/Linux ou WSL, avec le Docker Linux isolé. Pour AMD64, choisir `REVIEW_TARGET_ARCH=amd64` et une base de cette architecture. Le builder classique ne fournit pas automatiquement `TARGETARCH` : le second build le passe explicitement et vérifie l'architecture réelle de Node.

`prepare-context.mjs` exporte HEAD et un Git minimal avec ce commit, son arbre racine et les objets de cet arbre. Aucun fichier non suivi, config/remotes/hooks/reflogs ou historique Git utilisateur. Il refuse les attributs actifs `export-ignore`/`export-subst` et vérifie l'arbre et sa propreté avant/après construction. Cette limite au contenu suivi ne remplace pas l'audit d'un secret déjà committé.

La construction produit CLI/main/preload/renderer/web/mobile, les modules natifs Electron et le broker Node autonome. Codex officiel est installé sous `/opt/codex` sans compte personnel. Vérifier le moteur réellement sélectionné dans l'interface, pas seulement `codex --version`.

### Préparation native indispensable

Le desktop non empaqueté résout `native/provider-exec/.build/linux-<process.arch>/orca-provider-exec`. Son absence bloque le lancement géré de Codex, même si sa version et ses RPC directs fonctionnent.

Le Dockerfile utilise le **target canonique `linux-<arch>-glibc --host-compiler`**. Sur bookworm, le script existant choisit le lien statique car le glibc de compilation dépasse le floor du slot. Le gate propriétaire vérifie ELF/architecture et le floor desktop **Ubuntu 20.04 / glibc 2.31**, puis `readelf` confirme l'absence d'interpréteur dynamique. Le helper host desktop initial demandait `GLIBC_2.34` et a réellement été rejeté ; il n'est pas copié dans le runtime.

Seul le binaire validé est installé au chemin desktop canonique lors du `COPY`. Aucun stamp du target de construction n'est présenté comme un fingerprint desktop. Le code C et les scripts viennent du même checkout ; aucune libc d'un autre système n'est substituée dans la VM. L'artefact ARM64 obtenu par cette étape a passé les contrôles ; AMD64 reste à construire et à vérifier.

`agent-browser-linux-<process.arch>` reçoit son bit d'exécution **avant** le passage de `/opt` en lecture seule. Le helper Chromium conserve sa propriété root et son mode standard **4755**.

## Conteneur strict et repli natif

L'essai strict effectué dans la VM utilisait cette frontière ; ce lancement n'est pas validé sur Lima :

```sh
docker volume create "pegolotti-review-state-${SOURCE_PREFIX}"
docker run --detach --init --name pegolotti-review-host \
  --network host --user 10001:10001 --cap-drop ALL \
  --security-opt no-new-privileges --read-only \
  --pids-limit 512 --memory 8g --cpus 4 \
  --tmpfs /tmp:rw,nosuid,nodev,size=536870912 \
  --mount "type=volume,source=pegolotti-review-state-${SOURCE_PREFIX},target=/state" \
  "pegolotti-review-host:${SOURCE_PREFIX}"
```

Le réseau host désigne la VM Linux, pas le Mac. Aucun port CDP n'est publié sur le Mac. Un volume neuf contient le HOME réel du compte review, le profil ADE, le compte Codex et les données fictives. Aucun home du Mac/administrateur VM, agent SSH ou socket Docker n'est monté. La politique egress fondée sur l'UID ne protège pas un conteneur bridge dont le trafic passe par FORWARD.

Ne pas contourner l'échec constaté avec `--no-sandbox`, `--privileged`, seccomp unconfined ou une désactivation globale des user namespaces. Arrêt ciblé : `docker stop --time 20 pegolotti-review-host`. Ne pas importer son `/state` dans le repli natif.

Le **repli natif validé pour le démarrage** extrait seulement `/opt/pegolotti` et `/opt/codex` d'une image/conteneur arrêté. Un compte review UID/GID 10001, mot de passe verrouillé et sans groupe sudo/Docker, possède dès sa création `/state/home` et `/state/profile` neufs, mode 0700. Aucun HOME existant n'est redirigé ou copié.

L'unité root-owned lance Node 24.22.1 et `/opt/pegolotti/review-entrypoint.mjs` avec les variables exactes de l'image, sous D-Bus/Xvfb privés. Les arbres `/opt` restent root-owned et non inscriptibles. Les bibliothèques nécessaires viennent des dépôts Ubuntu signés, sans glibc Debian substituée.

Le service exige la politique egress avant son lancement avec `Requires` et `After`, utilise `ProtectSystem=strict`, `ProtectHome=yes`, `/state` inscriptible et des temporaires privés. Homes administrateur et socket Docker lui sont inaccessibles. `NoNewPrivileges=no` permet le helper Chromium setuid standard ; le renderer conserve son propre `NoNewPrivs=1` et seccomp. Aucun changement AppArmor n'a été nécessaire au démarrage observé. Cette preuve ne qualifie pas tous les outils.

## Ports effectifs

Le bureau de cette recette n'est pas empaqueté : son port RPC préféré est **6769**, même avec `NODE_ENV=production`. Le port 6768 est le défaut empaqueté ; il ne faut pas le présumer fonctionnel ici. Le runtime peut utiliser son fallback mémorisé ou une autre allocation si le préféré est occupé. Lire l'endpoint réel avant de configurer ingress, broker ou téléphone. Ne pas employer un flag E2E ou serve uniquement pour forcer un port : ils changent aussi le réseau ou le démarrage métier.

| Listener                        | Contrat                                                   | Stabilité                                           |
| ------------------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| RPC mobile et assets web/mobile | WebSocket authentifié/E2EE et chemins statiques bornés    | Préféré 6769 en non empaqueté ; fallback possible   |
| Hooks d'agents                  | POST `/hook/*`, status/permissions, token d'installation  | Port 0 à chaque démarrage ; endpoint privé republié |
| Extension fournisseur           | WS `/pegolotti-browser`, identité d'extension et jumelage | Port mémorisé, remplacé si collision                |
| MCP métier `BotToolRelay`       | `/bot-tools/<id>/mcp`, grant bearer du bot                | Port 0 au premier grant du processus                |
| CDP fournisseur `CdpWsProxy`    | Proxy lié au webContents et à son token                   | Port 0 par cycle de fenêtre                         |
| CDP de recette                  | Contrôle du bureau caché                                  | `127.0.0.1:9222`, jamais public                     |

Les numéros éphémères observés un jour ne constituent pas une allowlist durable. Qualifier les services internes de la VM dédiée, tout en gardant Mac/LAN et les services administratifs privilégiés refusés. Les RPC métier, hooks et fenêtres navigateur doivent rester utilisables après redémarrage. Le proxy de refus des frames plugin alloue aussi un port mais détruit toute connexion : ce n'est pas une API à exposer. Les règles effectives et leur cycle de vie restent à qualifier pour l'accès reviewers.

## Configuration et recette par l'interface normale

Utiliser Playwright CDP **dans la VM** vers `http://127.0.0.1:9222`, avec captures des renderers cachés, sans activation. Aucun contrôle distant public.

1. Vérifier commit/canal/profil, services prêts et absence de serve. Suivre l'accueil normal et vérifier les assistants ; aucun handler privé de provisioning ni réglage injecté.
2. Dans Réglages → Général, activer le Mode Expert ; dans Agents → Codex, utiliser Arguments et Environnement. Configurer le fournisseur local, son vrai endpoint et le catalogue compatible. Garder la commande `codex` résolue depuis le PATH épinglé : le statut refuse volontairement d'exécuter une commande personnalisée pour une simple vérification. Aucun compte ou historique utilisateur importé.
3. Vérifier le moteur lancé et la destination de la conversation fictive. Les RPC officiels 0.173 `config/read`, `modelProvider/list` et `getAuthStatus` ont été lus avec handshake experimentalApi et fournisseur local, sans appel au modèle. Ce dernier peut retourner `authMethod=null` et `requiresOpenaiAuth=false` ; aucun faux `auth.json` n'est nécessaire. Le placeholder non secret d'un service local se configure dans le champ Environnement normal.
4. Lire **Examiner l'autorisation** → **Partage avec un fournisseur d'IA**, puis utiliser son contrôle normal après examen de la destination exacte. Aucun fichier `aiSharing`, booléen injecté ou callback d'accord simulé. Le mobile distant ne peut pas autoriser à la place de l'hôte.
5. Ouvrir Connexions par la navigation normale, puis qualifier jumelage et révocation. Le broker invoque la CLI propriétaire du même profil ; aucune API administrateur publiée.

Vérifier le reverse SSH VM→passerelle loopback du modèle depuis l'environnement effectif : les loopbacks Mac, VM et conteneur bridge sont distincts. La présence d'une configuration ne prouve pas sa connectivité.

## Broker et preuves avant exposition

La CLI et son socket restent internes. Le broker exige configuration et secret Basic privés 0600 sous `/state/config`, avec profil fictif explicitement attesté. Retirer seulement ses variables de routage héritées pour que sa configuration soit l'autorité :

```sh
env -u ORCA_USER_DATA -u ORCA_USER_DATA_PATH -u CODEX_HOME \
  node /opt/pegolotti/out/review-broker.mjs --config=/state/config/broker.private.json
```

Exécuter sous le compte review dans l'environnement isolé, jamais depuis le profil habituel. Le broker rétablit les chemins explicites pour chaque commande owner ; aucun mot de passe en argv/env. Son HTTP reste loopback. Le proxy TLS doit joindre les vrais endpoints validés ; cette recette ne crée aucun credential reviewer ni certificat.

Avant « accès complet », prouver depuis deux installations natives : assistants, historique fictif, vraie réponse du modèle local, pièces jointes fictives, navigateur/capture si proposés, reconnexion après redémarrage, offres indépendantes et révocation A sans couper B, signalement avec vrai reçu. Vérifier sorties réseau et absence de cloud/push/télémétrie Orca. Compilation, sandbox, RPC et interface isolées ne remplacent pas cette matrice.

Conserver l'état fictif pendant l'examen et arrêter normalement son service ou conteneur. Après retrait de cet environnement seulement, nettoyer ses propres sorties et volumes ; jamais le profil habituel.
