# Accès de revue mobile et bureau

Ce broker prépare des invitations pour un **vrai hôte ADE dédié**, contenant uniquement des données fictives. Il ne fournit ni hôte, ni modèle, ni tunnel. Il n'est pas déployé par sa présence dans le dépôt. La démonstration et la connexion de l'utilisateur restent distinctes.

## Prérequis d'isolation

- Compte système de service ou VM dédié, sans profil, authentification, conversations ni dossier `CODEX_HOME` d'un utilisateur. Ne pas copier ou lier ces données. Un nouveau dossier ADE sur le compte système habituel ne suffit pas à isoler la découverte des historiques.
- Hôte ADE et authentification fournisseur dédiés, avec données fictives. Vérifier les assistants, l'historique, les pièces jointes, le vrai modèle et le signalement avant de promettre un accès complet aux reviewers.
- CLI propriétaire construite avec `pair --mobile --new-device --json`. Les anciennes CLI sont refusées. Cette option crée un ticket distinct, valable dix minutes, sans retirer les invitations précédentes ni les appareils jumelés. Le plafond des offres en attente est appliqué par l'hôte.
- Origine HTTPS stable et proxy WebSocket TLS vers le runtime isolé. Le broker écoute exclusivement `127.0.0.1`. Le proxy préserve `Host`, `Origin` et le corps, sans journaliser Authorization, corps de réponses, URL de jumelage ni QR. Aucun accès RPC administrateur ne doit être publié. Conserver le chiffrement E2EE et la vérification de la clé de l'hôte.

Le broker vérifie les permissions POSIX ; Windows est refusé tant qu'une vérification équivalente des ACL n'est pas disponible. L'exécution passe par `@orca/process-host`, sans shell.

Les invitations bureau sont désactivées tant qu'aucune `runtimeCommand` n'est configurée. Une invitation `scope: mobile` n'est jamais transformée en invitation bureau : le client bureau la refuse.

## Configuration privée

Créer les dossiers du profil et de son compte Codex avec le mode `0700`. Le fichier `mobile-review-host.json` à la racine du profil, mode `0600`, atteste l'installation de service :

```json
{
  "kind": "pegolotti-isolated-mobile-review-host",
  "fictionalDataOnly": true,
  "dedicatedServiceAccount": true
}
```

Cette déclaration n'isole pas le système à elle seule : l'opérateur doit vérifier le compte et l'hôte. Les emplacements habituels Pegolotti et Codex sont refusés ; `HOME` reste inchangé. Le sous-processus reçoit seulement le profil et le compte dédiés, sans hériter des secrets fournisseur ou de la configuration de routage de l'appelant.

Créer séparément un fichier privé mode `0600` contenant `{"username":"…","password":"…"}`. Utiliser un mot de passe aléatoire d'au moins 32 caractères, communiqué exclusivement dans les champs privés de revue. Aucun identifiant ne doit être placé en argument, variable d'environnement ou dépôt Git.

Créer un fichier de configuration mode `0600` avec des chemins absolus, par exemple :

```json
{
  "publicOrigin": "https://review.example.com",
  "expectedEndpoint": "wss://review.example.com/ade-rpc",
  "expectedPublicKeyB64": "CLE_PUBLIQUE_REELLE_DE_L_HOTE_ISOLE",
  "profilePath": "/srv/pegolotti-review/profile",
  "codexHome": "/srv/pegolotti-review/profile/account",
  "secretFile": "/srv/pegolotti-review/basic.private.json",
  "port": 38489,
  "command": { "program": "/chemin/absolu/node", "prefixArgs": ["/chemin/absolu/cli/index.js"] }
}
```

L'exemple n'est pas une configuration opérationnelle. La clé publique, l'endpoint WSS et le lien renvoyés par la CLI doivent correspondre exactement à l'hôte configuré. Le broker ne réécrit aucun de leurs octets.

Pour activer le bureau après qualification de l'hôte, l'opérateur peut ajouter une commande fixe distincte :

```json
{
  "runtimeCommand": {
    "program": "/chemin/absolu/node",
    "prefixArgs": ["/chemin/absolu/runtime-review-offer.mjs"]
  }
}
```

Cette commande reçoit uniquement `--address <expectedEndpoint> --json`, avec la destination issue de la configuration privée. Elle doit utiliser une opération propriétaire native qui émet une vraie offre `scope: runtime`, avec une expiration native d'au plus une heure. Sa sortie est le même contrat JSON que la CLI : `ok: true` et un `result` avec `available: true`, `scope`, `deviceId`, `endpoint`, `pairingUrl`, `offerExpiresAt`. Le broker contrôle aussi le scope décodé, l'UUID, la clé publique, l'endpoint exact, l'absence de relais et l'expiration réellement reçue, avec trente secondes de tolérance d'horloge.

Le CLI historique `pair` sans `--mobile` peut renvoyer une offre runtime sans expiration : ce n'est pas une commande opérationnelle à configurer ici. L'opérateur ne doit ni fabriquer une date d'expiration ni modifier le code d'une offre mobile. `--new-device` reste réservé au mobile. L'opérateur runtime doit gérer ses invitations en attente sans réutiliser le même secret pour plusieurs reviewers, sans rotation ni révocation d'un appareil déjà jumelé.

L'opération native `mobile:getRuntimePairingUrl` applique une heure, mais une destination publique appelle aussi `ensureNetworkExposure()`. Avant de configurer un adaptateur local, vérifier le bind effectif, le pin éventuel, les redirections réseau et l'isolation de l'hôte. Un bind loopback pincé est refusé plutôt qu'élargi. Ne pas publier de contrôle propriétaire/CDP, élargir le réseau ou télécharger un modèle pour rendre cette commande disponible. Aucun adaptateur runtime n'est déployé par ce module.

L'arrêt d'une commande ne garantit pas l'annulation d'un IPC natif déjà envoyé. Une déconnexion ou un délai dépassé peut laisser une invitation créée sans qu'elle ait été affichée. L'opérateur doit refuser sa réutilisation et prévoir l'expiration native ou une intervention ciblée sur cette seule invitation ; ne pas promettre un nettoyage immédiat ni révoquer un appareil existant pour débloquer une demande.

Depuis un checkout préparé, avec les dépendances et `@orca/process-host` construits :

```sh
node --import tsx config/scripts/mobile-review-access/mobile-review-broker.mjs --config=/chemin/config.private.json
```

## Parcours et limites

`GET /healthz` indique seulement que le broker répond, sans secret. `GET /` demande l'authentification Basic et présente le formulaire. Seul `POST /pair`, authentifié et provenant de l'origine HTTPS configurée, peut préparer une invitation. Son corps fermé `action=pair` conserve le parcours mobile et son QR/lien ; `action=pair-runtime` appelle uniquement la commande runtime fixe, si elle existe, et affiche les instructions de collage dans les paramètres des serveurs distants du bureau. Les autres valeurs et paramètres supplémentaires sont refusés. Les réponses sont `no-store`, sans référent, sans CORS et interdites en iframe. Une seule commande peut être active, partagée entre les deux parcours ; son délai est de dix secondes. Les corps, sorties de commande et erreurs sont bornés et ne sont jamais journalisés.

Le reviewer peut revenir à la même adresse avec les mêmes identifiants pour une autre installation. Chaque POST mobile obtient une invitation différente ; le lien lui-même expire. Pour le bureau, l'opérateur doit qualifier l'indépendance des invitations ou refuser temporairement une demande tant qu'une autre invitation attend son scan. Après jumelage, l'autorisation propre à l'appareil persiste jusqu'à révocation. L'hôte doit rester accessible pendant les examens, et les appareils d'un examen ne doivent pas être révoqués avant sa fin.

La recette locale utilise uniquement des identifiants fictifs et des commandes opérateur de test. Elle vérifie les limites HTTP, le refus du bureau sans configuration et la validation séparée des offres ; elle ne prouve ni déploiement public, ni authentification d'un vrai fournisseur, ni réponse de modèle. La recette réelle doit aussi vérifier deux appareils indépendants, une réinstallation, la reconnexion, la révocation d'un seul appareil et le signalement natif. L'accès aux assistants et au modèle de l'hôte doit être qualifié depuis le paquet bureau exact, sans demander un compte fournisseur personnel au reviewer.
