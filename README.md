# Pegolotti ADE

Application de bureau pour les achats, les fournisseurs et les assistants du restaurant.
Le projet est un fork d’Orca ; les fonctions métier et les interfaces se développent dans une base de code commune.

## Installer

Les versions distribuées directement sont disponibles dans les [releases Pegolotti](https://github.com/syntonomy/pegolotti-ade/releases).
La version publique actuelle est disponible pour Mac Apple Silicon. Les paquets des Stores ne sont pas encore publiés.

| Distribution                                  | Fonctions                                                                               | Mises à jour                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------- |
| Téléchargement direct macOS / Windows / Linux | Standard, selon les capacités de la plateforme                                          | Canal de livraison Pegolotti |
| Mac App Store                                 | Édition Lite : assistants natifs et modules métier intégrés, dans le sandbox Apple      | Mac App Store                |
| Microsoft Store                               | Application Windows de bureau empaquetée en AppX, sans appliquer les restrictions Apple | Microsoft Store              |

Le [guide de distribution](docs/DISTRIBUTION.md) décrit les commandes, les signatures, les sorties et les validations de chaque canal.
Le [guide métier](docs/PEGOLOTTI-ADE.md) décrit les missions, les fournisseurs et les modules Pegolotti.
Le [parcours Pegolotti](docs/PEGOLOTTI-PARCOURS.md) décrit, de l’ajout d’un fournisseur à Mon magasin, qui agit, avec quelle preuve et quel geste reste au propriétaire.

## Développer

Préparer les [outils de développement](docs/development.md), Node.js 24 et la version de pnpm déclarée dans `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm -C mobile install --frozen-lockfile
pnpm dev --worktree-profile
```

Les changements d’interface et de métier se font une seule fois dans `src/`.
La politique de canal se trouve dans `src/shared/distribution/distribution-policy.ts` ; les restrictions du sandbox restent spécifiques à Apple.
Le développement utilise un profil distinct du profil habituel.

## Vérifier et contribuer

Lire [AGENTS.md](AGENTS.md), le [guide de contribution](.github/CONTRIBUTING.md) et le [système de design](docs/STYLEGUIDE.md).
Utiliser des branches `codex/<sujet>` courtes et des PR vers `main`.

```sh
pnpm tc
pnpm check:distribution
pnpm check:distribution-regressions --base=origin/main
pnpm check:changed --base=origin/main --maxWorkers=2
```

Les contrôles ciblés de distribution ne remplacent pas le contrôle global ; la dette de contrôles héritée est décrite dans le guide de distribution.
Ne pas publier un paquet sans recette de son installation, de ses données et de son canal de mise à jour.

## Projet amont et licence

Le moteur de bureau vient d’[Orca](https://github.com/stablyai/orca), sous [licence MIT](LICENSE).
Les identifiants techniques `orca` conservés assurent la compatibilité des données, des outils et des protocoles internes.
La [documentation amont en français](docs/readme/README.fr.md) reste disponible ; ses téléchargements et services concernent Orca.
