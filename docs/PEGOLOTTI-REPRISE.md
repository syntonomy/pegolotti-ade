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
- La revue de 89 articles était à reprendre. Le dernier échec de l’ancien compte
  était « The agent hit its weekly limit. » La bascule vers le compte du second
  profil, demandée explicitement par l’utilisateur, est maintenant effectuée dans
  la gestion centrale de Pegolotti. L’ancien message de quota n’est pas un diagnostic
  du compte désormais sélectionné.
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

Deux fixtures héritées ont également été corrigées, sans modifier la production :
le transport de test attend maintenant la restauration asynchrone des cookies
avant de produire sa réponse HTTP ; le conflit de poids de colis s’appuie sur un
attribut qui nomme explicitement le colis. Leurs assertions métier sont conservées.

## Livraison locale et compte IA

- Application normale installée : `/Applications/Pegolotti ADE.app`.
- Source compilée : `ab3360afed49ddae1b32f7d01d0a8e2008280778`.
- Version : `1.4.270-local.1796925537207.ab3360afed49`.
- SHA-256 ASAR : `9d30cb7ce3a2371ab15e78fc5d752a9f177c16d0e4d1c2554e25c23506c57da9`.
- Les cinq preuves du canal Direct et 6 189 empreintes de fichiers empaquetés ont
  été vérifiées. Les commits suivants concernent les fixtures de test et ce relais ;
  ils ne changent pas le code exécuté par cette compilation.
- Compilation locale sans signature ni notarisation demandée. Lite inchangée,
  aucun Store touché. Un unique ZIP de secours de la normale remplace le secours
  précédent dans `.build/pegolotti-local-backup.noindex/` du checkout d’origine.
- L’installation conserve octet pour octet les bases métier à froid. Après
  redémarrage, la comparaison en lecture seule confirme les 115 commandes,
  810 lignes, 117 périodes de promotions, références d’origine, stocks, brouillon
  de préparation et liaisons de comptes fournisseurs conservés.
- Le compte du second profil a été importé par l’opération native locale
  `accounts.addCodexFromHome`, puis sa destination de partage configurée dans
  l’onboarding central. Aucun identifiant secret n’est inclus dans Git.
- Le moteur géré `0.175.0` est prêt et connecté. `agentSession.accountUsage` confirme
  le nouveau compte pour le prochain tour de l’Agent Produits, avec du quota
  disponible. La file durable a été reprise via `agentSession.queuedMessagesResume`.
- L’interface de Mon magasin a été vérifiée hors écran sur le profil habituel.
  La reprise a produit de nouveaux reçus métier : dernier relevé à 19 h 25 Paris,
  54/89 articles examinés, 87/93 comparaisons locales vérifiées, 6 restantes et
  10 conclusions locales demandant encore des preuves. Ces compteurs évoluent :
  relire `window.api.pegolotti.productReviewActivity()` avant toute intervention.

Les détails de livraison, compte, préservation et captures restent privés sous
`.build/pegolotti-resume.noindex/` dans le nouveau worktree. L’Agent Produits
poursuit la file dans l’application ; ne pas lui confier un doublon de la même
affectation ni interpréter une proposition en attente comme une fusion réussie.

## Validation et limites

- Compilation Mac complète réussie, y compris les ressources mobiles après
  installation figée de leurs dépendances ; typage complet réussi.
- Qualité des changements depuis `origin/main` : zéro nouvelle anomalie sur
  691 fichiers. Les ratchets d’API bloquantes et de helpers passent sans relever
  leurs budgets.
- Vérification ciblée de la reprise : les 30 contrôles hors tests sont réussis.
- Les suites métier directes ont exercé 997 tests dans 293 fichiers : 993 réussites
  initiales. Les deux fixtures défaillantes ont été corrigées et leurs suites
  repassées (16 et 20 tests réussis). Les deux autres échecs viennent du garde-fou
  qui interdit des caches de tests sous `codex-home` ; ces tests inchangés passent
  hors de ce chemin (5 tests). Le garde-fou reste actif.
- Les sélections automatiques `related` de `check:changed`, très larges sur cette
  pile, ont été interrompues après 8 à 10 minutes. Aucun succès global de toutes
  les suites héritées n’est revendiqué. Le test du pool Vitest imbriqué échoue
  également dans ce chemin, et réussit dans le checkout principal ; cela ne prouve
  pas une régression produit. Garder cette limite visible lors d’une intégration.

## Point bloqué Khadispal

Le 10 décembre 2026, l’utilisateur a explicitement choisi **« Laisser Khadispal
en attente »**. Conserver ce choix lors de la reprise par l’autre profil et ne pas
relancer sa recette de panier sans une nouvelle demande.

La demande Khadispal de la campagne reste en `waiting-user`, diagnostic
`cart-restoration-unverified`. L’ancien test Easy CMD avait enregistré
`read`, `add`, `set-quantity`, puis `restored:false` après une rupture réseau.
L’absence de commande finale ne prouve pas la restauration du brouillon.

Aucun journal `cartRecovery` ni instantané authentifié du panier initial n’a été
retrouvé dans ses 45 sorties d’outils natives. Le panier vide cité dans un contrat
est un exemple de test, pas une observation réelle. Ne pas supprimer le diagnostic,
fabriquer un journal, restaurer d’anciennes quantités supposées, ni recréer une tâche
pour contourner ce verrou.

La prochaine étape est l’inspection du brouillon réel avec le restaurateur pour
identifier les lignes/quantités à conserver ou à retirer, ou confirmer que le
brouillon inspecté est l’état voulu. Le seul Retry ne peut pas lever ce diagnostic.
Depuis P13, la fiche de la demande propose au propriétaire « J’ai vérifié le panier
fournisseur, il est propre » seulement quand la reprise native ne peut plus restaurer
le panier elle-même (journal en revue manuelle, absent ou reprise bloquée). Cette
action enregistre la décision (`cartOwnerCheckedAt`), lève le verrou et replanifie la
reprise. À la réactivation, Easy CMD réutilise la sonde restaurée du connecteur actif
sur le même compte seulement si elle date de moins de 7 jours et vient de la même
compilation ; la preuve garde son heure de vérification d’origine. Ne pas annoncer une restauration de l’ancien panier
qui n’a pas pu être prouvée, et ne déclencher cette action qu’à la demande du
propriétaire.

Ne pas considérer comme résolus les doublons sans reçu métier, les tâches encore
en attente de crédit, ni les recettes de panier sans preuve de restauration. Garder
les données réelles, sauvegardes, cookies et journaux privés hors de Git.
