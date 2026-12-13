# Useful Commands

- **Typecheck**: `pnpm tc` (or `tc:node` / `tc:cli` / `tc:web`)
- **Test**: `pnpm test [path/to/file.test.ts] --maxWorkers=2`; incremental: `pnpm test:changed [path] --maxWorkers=2` ([details](.github/CONTRIBUTING.md#targeting-local-tests)). Separate rendered UI E2E checks need explicit, reproducible viewport/state.
- **Lint/format**: Basic: `pnpm exec oxlint <files>`; full lint gate: `pnpm lint`; formatting: `pnpm exec oxfmt --check <files>` (fix: `--write`). Applicable gates include `pnpm check:code-quality:changed <base>` and `pnpm check:flaky-test-pattern-ratchet`.

> [!IMPORTANT]
> Run `pnpm check:changed` after your last edit/rebase, right before every push. Never `--no-verify`.

If selection fans out excessively, use scoped checks and report limits. Use the PR base (default `origin/main`; `ORCA_CODE_QUALITY_BASE=<ref>` for stacks). `--base=HEAD` and dirty-only checks provide incremental evidence only.

# Don't Poll the CI

Use `gh run watch <run-id> --compact --exit-status` or `gh pr checks --watch` to prevent token waste

# Repo Rules

- Ensure main is always releasable
- Never break the CI. If it's broken, merge fixes.
- **Do not add tests by default.** Low-value tests cost more than they catch. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files, or mocks), and runs at the single layer that owns the behavior. Never test copy/translations, CSS classes, constants, third-party libraries, private state, timing, or work counts. If you touch a test like that, delete it instead of updating it. One exception: a perf contract in a `*.performance.test.{ts,tsx,mjs}` file may count work ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)). If not convinced see [anti-patterns](./docs/agents-md-refs/test-antipatterns.md).

# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role.

# Electron UI Validation

- Always run tests and agent-launched apps in the background with `ORCA_BACKGROUND_LAUNCH=1`.
- Never steal monitor focus or reveal test windows: no `show()`, `showInactive()`, `bringToFront()`, `app.focus()`, or OS activation. Use CDP screenshots of hidden renderers.
- Keep native-focus and visible-window tests paused on the user's desktop; run them on an isolated display or CI.
- Rebuild modified launch-policy code before running an app (stale build wrappers are not safe).
- Use the `$electron` skill and Playwright CDP for rendered Orca UI checks. Do not use computer-use for Orca UI validation.
- Screenshot presentational components without Electron: `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)).

# Canaux de distribution Pegolotti

- Reprise entre profils Codex : lire [le compte rendu de reprise](docs/PEGOLOTTI-REPRISE.md) avant de poursuivre la campagne fournisseurs et rapprochements. Il indique la branche active, les validations et les points encore bloqués ; vérifier son commit et l'état Git avant de reprendre.

- Les soumissions Store sont gelées sur demande de l’utilisateur. Laisser les dossiers déjà en cours dans leur état actuel ; ne pas envoyer de nouveau paquet, modifier une fiche ou ses justificatifs, soumettre une revue ni déclencher une publication Store sans une nouvelle demande explicite. Les développements et livraisons locales peuvent continuer indépendamment.
- Utiliser une base `main` commune et des branches `codex/<sujet>` temporaires ; aucune branche permanente par OS ou Store.
- Lire `docs/DISTRIBUTION.md` avant de modifier la compilation, les signatures, les mises à jour ou les capacités d’une édition.
- Garder `PEGOLOTTI_DISTRIBUTION` cohérent dans main, preload, renderer et CLI. Ne pas appliquer les restrictions Apple à Windows par défaut.
- Les mises à jour et les installations de maintenance externes sont désactivées dans les deux Stores ; leurs mises à jour passent par le Store natif.
- Ne pas empaqueter des sorties d’un autre canal ; les gardes de provenance font partie de la livraison.

# Livraison de Pegolotti

Les accès nécessaires se configurent dans l’onboarding initial du profil : compte et fournisseur IA, autorisation de partage valable pour tous ses assistants et accès système utiles. Mémoriser les choix pour la destination configurée ; ne pas redemander une autorisation par fournisseur ou par tâche. Un changement réel de destination ou une révocation doit être traité dans cette configuration centrale. Les validations imposées par macOS restent des décisions de l’utilisateur, sans déclarer un accès accordé quand le système le refuse.

L’onboarding doit lancer les demandes macOS prises en charge dans un parcours guidé, une à la fois. Quand macOS exige un réglage manuel, ouvrir le panneau précis et présenter l’application à ajouter, plutôt que demander à l’utilisateur de chercher. Ne pas lancer de véritables demandes système pendant les tests hors écran sur le bureau utilisateur.

En développement et pour l’usage personnel de l’utilisateur, livrer une compilation locale sans lancer de signature ni de notarisation. La signature, la notarisation et les paquets de distribution signés se font uniquement sur demande explicite de l’utilisateur ; ne pas les demander ou les déclencher automatiquement à chaque correction.

Pour chaque correction de Pegolotti destinée au bureau, installer la compilation validée dans l’emplacement utilisé par le lanceur habituel. Fermer proprement l’instance Pegolotti, vérifier le parcours corrigé hors écran sur le profil habituel, puis rouvrir le bureau et confirmer qu’il répond sur la nouvelle compilation avant de terminer.

## Espace disque et copies locales

- L’utilisateur demande deux applications distinctes dans `/Applications` : Pegolotti ADE normale pour l’usage quotidien et Pegolotti ADE Lite pour l’édition Apple. Prévoir des identités, profils, protocoles et services locaux séparés ; ne pas remplacer une édition par l’autre ni ouvrir simultanément leurs bases de données depuis les deux applications. Conserver au maximum une installation par édition. Les compilations temporaires doivent rester dans un dossier `.noindex`.
- Après une livraison validée et publiée, supprimer les sorties de compilation, archives de test et téléchargements en doublon créés pour cette livraison. Vérifier les fichiers publiés avant ce nettoyage.
- Conserver au maximum une version de secours compacte par édition dans un dossier `.noindex`, sans autre bundle `.app` découvert par Spotlight. Remplacer le secours précédent après validation du nouveau.
- Ne jamais supprimer le profil habituel, ses données ou des sauvegardes contenant des données uniques pour libérer de l’espace. Écarter les copies de test des enregistrements LaunchServices, sans réinitialiser globalement macOS.
- En fin de livraison, vérifier les copies restantes et indiquer le nettoyage effectué. Ne pas accumuler une nouvelle sauvegarde complète à chaque tentative.

# Code Style

## Reuse Before Reimplementing

Before writing new logic at any scale extend or generalize it instead of building a parallel version.

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

## File and Module Naming

Never use vague names like `helpers`, `utils`, `common`, `misc`, or `shared-stuff` for files, folders, or modules. They carry zero info and tend to become dumping grounds. Name files after what they _actually_ contain — prefer the concrete domain concept (e.g. `tab-group-state.ts`, `terminal-orphan-cleanup.ts`) over the generic role (`tabs-helpers.ts`, `terminal-utils.ts`). If you find yourself reaching for `helpers`, the file probably has more than one responsibility and should be split, or there's a better name hiding in the code that describes what the functions operate on.

# First Class Citizens

Every change must consider these areas:

1. Cross-Platform Support (mac/linux/windows)
   - Guard platform-specific behavior at runtime; use platform-aware shortcuts, paths, and existing process wrappers. Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md).
2. Remote hosts
   - Features should work locally and on remote hosts
3. Mobile
4. Folder Workspaces
   - Don't assume every workspace is a git worktree.

# Footguns

## Git / GitHub

If changing code around `git`, `gh`, source-control, or review behavior read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).
