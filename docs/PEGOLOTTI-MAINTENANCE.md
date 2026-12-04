# Maintenir Pegolotti

Les éditions directe, Mac App Store et Microsoft Store utilisent les mêmes modules métier et interfaces. Les différences de distribution passent par la politique de canal décrite dans [DISTRIBUTION.md](DISTRIBUTION.md). Une évolution de produit ne demande pas une branche permanente par plateforme.

## Données et cycle de vie

| Responsabilité                                    | Propriétaire                                          |
| ------------------------------------------------- | ----------------------------------------------------- |
| Profil actif et ouverture du service              | `src/main/startup/pegolotti-profile-service-owner.ts` |
| API du service métier                             | `src/main/pegolotti/index.ts`                         |
| Composition des connexions, collectes et moniteur | `src/main/pegolotti/supplier-service-runtime.ts`      |
| Démarrage, suspension et fermeture                | `src/main/pegolotti/supplier-service-lifecycle.ts`    |
| Accès public aux données métier                   | `src/main/pegolotti/supplier-business-records.ts`     |
| État de connexion présenté aux interfaces         | `src/main/pegolotti/supplier-record-projection.ts`    |
| Protocole, clients et exécution SQL               | `src/main/pegolotti/database-worker/`                 |

Le processus principal possède les sessions natives, les dialogues, le réseau et les autorisations. Le worker possède SQLite et ses transactions métier. Les clients exposent des Promises : attendre les résultats avant de lire un champ, filtrer une collection ou décider qu’une opération est autorisée. Un callback d’autorisation native doit retourner immédiatement un booléen ou lever une erreur ; lui transmettre une Promise autoriserait à tort l’opération.

`service.ready` attend l’ouverture des données et la restauration des métadonnées. `pause()` suspend les collectes et conserve le stockage ; `stop()` ferme définitivement le service et son worker. Un service arrêté ne doit pas être redémarré. Le propriétaire du profil regroupe les ouvertures concurrentes et libère l’ancien service au changement de profil.

## Autorisations pendant les opérations asynchrones

Capturer l’objet du profil et l’instance de service, puis revalider leur identité après chaque attente susceptible de changer le contexte. Comparer uniquement un identifiant ne suffit pas lorsqu’on quitte un profil puis qu’on y revient.

Les outils natifs et les opérations MCP propagent leurs gardes par `withPegolottiDatabaseAuthority`. Le worker demande une validation de ces gardes avant d’exécuter la commande et avant le commit de chaque connexion SQL ; le client les vérifie aussi avant de restituer le résultat. Une transaction métier interne devient un savepoint dans la transaction de la connexion. Un refus annule cette transaction et supprime ses notifications ; les instances de stockage sont réouvertes après une erreur pour ne pas réutiliser un cache modifié avant le rollback. La synchronisation atomique attend uniquement dans le worker, jamais dans le processus principal. Une révocation avant l’exécution refuse l’écriture ; une révocation pendant une lecture empêche d’en remettre le résultat.

Les preuves de coordination et de maintenance associent leurs lectures à une révision. Les callbacks natifs utilisent ensuite une preuve synchrone et refusent les changements intervenus entre la lecture et l’action. Les tâches d’orchestration utilisent la commande canonique et ses écritures conditionnelles ; les modules Pegolotti n’ouvrent pas de transaction sur le stockage d’un autre domaine.

Les callbacks détachés de surveillance ne doivent pas hériter de l’autorité temporaire d’un appel d’assistant : utiliser `withoutPegolottiDatabaseAuthority` aux frontières de démarrage et de notification prévues à cet effet.

## Interface et traductions

Utiliser les composants et jetons du [guide de style](STYLEGUIDE.md), ainsi que le routage existant des liens externes. Garder les tâches asynchrones hors du rendu React et ne pas muter une ref pendant le rendu. Les catalogues anglais et français portent les nouveaux messages Pegolotti ; les autres langues conservent leurs traductions existantes et utilisent le repli anglais pour les nouvelles clés.

Résoudre les traductions lors de la lecture ou du rendu, plutôt qu’à l’import d’un module. Les outils de localisation contrôlent l’extraction, les messages protégés du protocole, les pluriels et les interfaces mobiles. Une valeur de protocole ou un discriminant interne ne doit pas être traduit.

## Vérifier une modification

Exécuter les vérifications avec `ORCA_BACKGROUND_LAUNCH=1` :

```sh
pnpm tc
pnpm lint --maxWorkers=2
pnpm check:ratchets
pnpm test src/main/pegolotti src/main/bots/pegolotti- src/main/startup/pegolotti- --maxWorkers=2
pnpm check:distribution
pnpm check:changed --base=origin/main --maxWorkers=2
```

Le dernier contrôle doit suivre la dernière modification ou le dernier rebase, immédiatement avant chaque push. Si la sélection des tests liés s’étend à une grande partie du dépôt amont, exécuter des suites pertinentes explicitement et consigner cette limite. Les tests de données utilisent le vrai stockage ; un contrat dédié lance également le vrai worker natif et vérifie la persistance ainsi que les révocations.

Les tests de compatibilité interversions hérités d’Orca utilisent le commit amont `3727100cc9dbcea6201f8a3e506676a3c4b53b18` et le tag `v1.4.224`. Un nouveau clone Pegolotti ne les obtient pas avec l’historique de `origin`. Avant ces tests, récupérer explicitement ces références depuis leur source officielle, sans ajouter de remote :

```sh
git fetch --no-tags --no-write-fetch-head https://github.com/stablyai/orca.git 3727100cc9dbcea6201f8a3e506676a3c4b53b18
git fetch --no-tags --no-write-fetch-head https://github.com/stablyai/orca.git refs/tags/v1.4.224:refs/tags/v1.4.224
```

Cette étape reste manuelle ; signaler un échec d’accès sans ignorer les tests.

Les plafonds historiques d’Orca n’autorisent aucune hausse de dette par fichier ou règle. Les contrôles globaux et la comparaison structurée des sources restent complémentaires. Ne pas ajouter d’exemption pour faire passer une correction.

Après une correction destinée au bureau, suivre la livraison et le nettoyage locaux de `AGENTS.md`. Qualifier chaque paquet Store recompilé dans son environnement avant soumission ; un succès des tests Node ne remplace pas une installation ou un essai du sandbox.
