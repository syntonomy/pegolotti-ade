# Reprise de Pegolotti ADE entre profils Codex

État de reprise du 10 décembre 2026. Ce document est le relais de la discussion
« Retrouver l’ancienne extension WinHub », interrompue par une limite d’utilisation.
Le journal original reste conservé dans le profil Codex d’origine.

## Branche et méthode de reprise

- Branche de travail : `codex/resume-product-reconciliation`.
- Point de départ : `2698595a82f2a6f05b8c98301fabd63aec45d5a8`, dernier commit de
  `codex/store-full-reconciliation` au début de la reprise.
- La nouvelle branche conserve les 98 commits qui séparaient ce point de départ
  d’`origin/main`. Le dossier de travail d’origine conserve sa branche et ses fichiers.
- Chaque instance travaille dans son propre worktree. Ne pas changer de branche
  dans le dossier utilisé par une autre instance et ne pas ouvrir deux applications
  sur le même profil métier.

Pour retrouver les avancées depuis l’ancien checkout, sans modifier ses fichiers :

```sh
git fetch origin
git log -8 --oneline origin/codex/resume-product-reconciliation
git show origin/codex/resume-product-reconciliation:docs/PEGOLOTTI-REPRISE.md
```

Lire ensuite `AGENTS.md`, `docs/DISTRIBUTION.md` et `docs/PEGOLOTTI-MAINTENANCE.md`.
Le compte rendu présent dans la branche distante fait foi pour ses validations ;
ne pas déduire une recette réussie d’un simple import marqué terminé.

## Travail demandé et état retrouvé

La demande en cours couvre les rapprochements automatiques après import et après
factures, tous les doublons déjà présents dans Mon magasin, la recréation des trois
connecteurs et leur recette complète, la conservation des données, puis la livraison
Mac locale. Les Stores restent gelés. Aucun achat ni paiement ne doit être envoyé
pendant les tests de panier.

État retrouvé en lecture seule :

- 115 commandes et 810 lignes sources ; les empreintes des faits d’achat étaient
  identiques à la sauvegarde précédant la campagne.
- 106 articles conservés, dont 89 actifs. Les articles fusionnés restent traçables.
- Catalogues : My Dolce Dessert 10 références, HFS 609, Khadispal 1 017. Les trois
  imports sont marqués terminés ; cela ne prouve pas toute la recette d’autonomie.
- HFS : même scan repris après mise à jour, 146 lots, 105 promotions actives et
  504 références sans promotion active dans le dernier relevé.
- La revue de 89 articles est à reprendre. Le dernier échec de l’Agent Produits
  est « The agent hit its weekly limit. » Le crédit de cette conversation Codex
  ne prouve pas que le compte configuré dans l’application dispose de crédit.
- Le rapprochement Chili Cheese / LW manque d’une attestation explicite de la
  marque commune. Une abréviation supposée ne doit pas devenir une preuve.
- L’ancienne recette était encore en échec : 19 périodes historiques avaient changé
  d’annotations d’unité/base de prix ; des contrôles de connecteurs, paniers et
  identités restaient ouverts. Consulter les preuves locales privées d’origine sous
  `.build/full-supplier-rebuild.noindex/evidence/` dans l’ancien checkout.

## Corrections et validations de cette reprise

Le contrôle d’identité prend désormais en compte les attributs de marque
explicitement publiés. Les marques contradictoires, mentions incidentes et sigles
sans attestation restent refusés. Les limites de mots évitent une fausse marque
commune dans un titre.

Le contrôle complet de la branche a révélé deux imports qui rendaient du SQL
accessible depuis le processus principal : la révision de la méthode d’identité
provenait d’un module de stockage, et la reprise de catalogue partageait un module
avec sa validation SQL. La révision reste identique ; elle est maintenant dans le
contrat partagé et la validation de reprise reste dans le graphe du worker.

L’enquête sur les 19 périodes a établi que le lecteur HFS actuel retire volontairement
des unités/bases non attestées. Une ancienne unité contenait du texte publicitaire
parasite ; réinjecter les anciens snapshots aurait aussi masqué des corrections de
format et de qualité. Aucune restauration de ces champs n’a été appliquée. Les 117
périodes et leurs faits financiers sont conservés ; l’ancienne observation brute
reste dans la sauvegarde précédant la campagne. Une archive de provenance ne doit
pas devenir une preuve commerciale actuelle.

En cours : validations complètes, compilation et livraison locale. Les résultats
définitifs seront inscrits ici avant la poussée finale.

Ne pas considérer comme résolus les doublons sans reçu métier, les tâches encore
en attente de crédit, ni les recettes de panier sans preuve de restauration. Garder
les données réelles, sauvegardes, cookies et journaux privés hors de Git.
