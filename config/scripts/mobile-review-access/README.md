# Accès mobile de revue

Ce broker prépare des invitations pour un **vrai hôte ADE dédié**, contenant uniquement des données fictives. Il ne fournit ni hôte, ni modèle, ni tunnel. Il n'est pas déployé par sa présence dans le dépôt. La démonstration et la connexion de l'utilisateur restent distinctes.

## Prérequis d'isolation

- Compte système de service ou VM dédié, sans profil, authentification, conversations ni dossier `CODEX_HOME` d'un utilisateur. Ne pas copier ou lier ces données. Un nouveau dossier ADE sur le compte système habituel ne suffit pas à isoler la découverte des historiques.
- Hôte ADE et authentification fournisseur dédiés, avec données fictives. Vérifier les assistants, l'historique, les pièces jointes, le vrai modèle et le signalement avant de promettre un accès complet aux reviewers.
- CLI propriétaire construite avec `pair --mobile --new-device --json`. Les anciennes CLI sont refusées. Cette option crée un ticket distinct, valable dix minutes, sans retirer les invitations précédentes ni les appareils jumelés. Le plafond des offres en attente est appliqué par l'hôte.
- Origine HTTPS stable et proxy WebSocket TLS vers le runtime isolé. Le broker écoute exclusivement `127.0.0.1`. Le proxy préserve `Host`, `Origin` et le corps, sans journaliser Authorization, corps de réponses, URL de jumelage ni QR. Aucun accès RPC administrateur ne doit être publié. Conserver le chiffrement E2EE et la vérification de la clé de l'hôte.

Le broker vérifie les permissions POSIX ; Windows est refusé tant qu'une vérification équivalente des ACL n'est pas disponible. L'exécution passe par `@orca/process-host`, sans shell.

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

Depuis un checkout préparé, avec les dépendances et `@orca/process-host` construits :

```sh
node --import tsx config/scripts/mobile-review-access/mobile-review-broker.mjs --config=/chemin/config.private.json
```

## Parcours et limites

`GET /healthz` indique seulement que le broker répond, sans secret. `GET /` demande l'authentification Basic et présente le formulaire. Seul `POST /pair`, authentifié et provenant de l'origine HTTPS configurée, lance la CLI et affiche le QR/lien. Les réponses sont `no-store`, sans référent, sans CORS et interdites en iframe. Une seule commande peut être active ; son délai est de dix secondes. Les corps, sorties de commande et erreurs sont bornés et ne sont jamais journalisés.

Le reviewer peut revenir à la même adresse avec les mêmes identifiants pour une autre installation. Chaque POST obtient une invitation différente ; le lien lui-même expire. Après jumelage, l'autorisation propre à l'appareil persiste jusqu'à révocation. L'hôte doit rester accessible pendant les examens, et les appareils d'un examen ne doivent pas être révoqués avant sa fin.

La recette locale utilise uniquement des identifiants fictifs et une CLI de test. Elle vérifie les limites HTTP et la validation des offres ; elle ne prouve ni déploiement public, ni authentification d'un vrai fournisseur, ni réponse de modèle. La recette réelle doit aussi vérifier deux appareils indépendants, une réinstallation, la reconnexion, la révocation d'un seul appareil et le signalement natif.
