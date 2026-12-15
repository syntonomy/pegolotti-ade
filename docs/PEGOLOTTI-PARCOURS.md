# Parcours de Pegolotti : de l’ajout d’un fournisseur à Mon magasin

Ce document est la spécification de référence du parcours voulu par le
propriétaire. Il décrit, pour chaque étape, **qui agit**, **quelle preuve fait
foi** et **quel geste humain reste**. Il complète :

- [CONNECTOR-WORKFLOW.md](CONNECTOR-WORKFLOW.md) pour le détail de la création
  d’un connecteur et ses règles de preuve ;
- [PEGOLOTTI-ADE.md](PEGOLOTTI-ADE.md) pour les écrans et les modules ;
- [DISTRIBUTION.md](DISTRIBUTION.md) pour les éditions, la compilation et la
  publication ;
- [PEGOLOTTI-REPRISE.md](PEGOLOTTI-REPRISE.md) pour l’état réel du profil
  habituel et les points encore bloqués.

Règle générale : le récit d’un agent n’est jamais une preuve. Seuls les reçus du
moteur (registre des connecteurs, relevés, imports, journaux de revue) disent
qu’une étape est faite. Un écran ou un agent qui ne peut pas prouver un résultat
le déclare inconnu ou partiel.

## Vue d’ensemble

| #   | Étape de la vision                                     | Agents et moteurs                                          | Preuve qui fait foi                                             | Geste humain restant                                         |
| --- | ------------------------------------------------------ | ---------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | Connexion aux fournisseurs et création des connecteurs | Agent Connecteurs (coordinateur et ouvriers), moteur natif | Registre des connecteurs, reçu d’activation, état d’import      | Nommer le fournisseur, première connexion, cas listés en 1.4 |
| 2   | Répartition du travail, agents qui repartent seuls     | Superviseurs du profil, agents métier                      | File durable des agents, journal, notifications                 | Compte IA et partage une fois, réponses « Besoin de vous »   |
| 3   | Tout savoir d’un fournisseur                           | Lecteurs du connecteur, relevés planifiés                  | Catalogue, prix, promotions, conditions relevées, sonde panier  | Ses propres remises négociées, s’il y en a                   |
| 4   | Analyse produit par produit (commandes et factures)    | Agent Commandes, Agent Factures, moteur d’import           | Commandes importées, couverture d’historique, factures classées | Déposer les factures reçues par e-mail                       |
| 5   | Mon magasin central, rapproché par un agent            | Agent Produits, Agent Achats                               | Revues par article, journal des fusions, liens d’achat          | Règles de remplacement une fois, exceptions, séparations     |
| 6   | Autonomie de bout en bout, visibilité, design simple   | Vue d’ensemble, journal, notifications                     | Épisodes du journal, demandes en attente, fraîcheur des données | Envoyer la commande et payer sur le site du fournisseur      |

## 1. Connexion aux fournisseurs et création des connecteurs

**Déclencheur.** Le propriétaire ajoute un fournisseur avec son nom et l’adresse
HTTPS officielle de son portail, directement ou en le demandant à l’Assistant
Pegolotti. Aucun agent ne propose encore un nouveau fournisseur à partir des
commandes ou des factures.

**Qui agit.**

1. ADE découvre les pages publiques du portail et ouvre la fenêtre de connexion
   sur la page de connexion réellement publiée par le site.
2. Le portail compte comme connecté seulement si une connexion a été vue dans la
   fenêtre ou si une page du compte a été lue.
3. ADE lance l’Agent Connecteurs. Son ouvrier enchaîne Découvrir, Construire,
   Recette fictive, Recette portail, Activer, puis Importer, selon
   [CONNECTOR-WORKFLOW.md](CONNECTOR-WORKFLOW.md).
4. À l’activation, le moteur lance le premier import et crée deux
   automatisations activées : un relevé quotidien du catalogue et un relevé des
   promotions.

**Preuves.** Le registre des connecteurs du profil conserve chaque étape, son
diagnostic et ses reprises. Activer est prouvé par le reçu natif d’activation et
Importer par l’état du catalogue complet ; ces deux étapes sont calculées à la
lecture, à partir de ces reçus. Une recette sur données fictives ne prouve pas
une connexion fournisseur.

**Session fournisseur.**

- Le propriétaire peut enregistrer l’identifiant et le mot de passe du portail
  sur la fiche du fournisseur. Ils sont scellés par le coffre du système
  (`supplier-credential-vault.ts`). Ils ne sont jamais transmis aux agents.
- Quand la session expire, ADE se reconnecte hors écran sur un formulaire simple.
  Un mot de passe refusé n’est jamais renvoyé.
- Application ouverte, une lecture légère maintient la session toutes les 10 à
  15 minutes.
- Les relevés sautés pendant une déconnexion reprennent après la reconnexion.

**Ce qui reste au propriétaire.**

- Donner le nom et l’adresse du portail.
- Se connecter une première fois dans la fenêtre du portail, ou enregistrer ses
  identifiants.
- Résoudre un captcha ou un second facteur : ADE ne les contourne pas. Il envoie
  une seule alerte « Reconnexion fournisseur nécessaire », puis la fiche propose
  « Reconnecter ».
- Confirmer « J’ai vérifié le panier fournisseur, il est propre » quand une sonde
  panier interrompue n’a pas pu être restaurée par le moteur. Cette action n’est
  proposée qu’après l’échec de la restauration native.

**Code de référence.** `src/main/startup/pegolotti-connector-request-ipc.ts`,
`src/main/pegolotti/connector-onboarding-worker.ts`,
`src/main/pegolotti/supplier-portal-automatic-login.ts`,
`src/main/pegolotti/supplier-session-keep-alive.ts`,
`src/main/pegolotti/connector-cart-owner-check.ts`,
`src/main/pegolotti/supplier-native-schedules.ts`.

## 2. Répartition du travail et agents qui repartent seuls

**Qui agit.** Des superviseurs du profil surveillent les agents Pegolotti et les
relancent sans geste humain :

- La file d’un agent reprend quand le quota IA ou l’autorisation de partage
  revient (`pegolotti-agent-queue-recovery.ts`).
- Quand le quota du compte IA est épuisé, les agents attendent sa remise à zéro
  et reprennent seuls. Le propriétaire peut aussi changer de compte IA : le
  travail suivant part sur le nouveau compte, avec l’autorisation déjà donnée
  chez le même fournisseur (`pegolotti-codex-account-switch.ts`).
- La revue de Mon magasin se met en pause pendant une limite de quota et reprend
  ensuite.
- Une question d’un ouvrier au coordinateur entraîne un rappel au coordinateur.
  Sans réponse, elle devient une demande « Besoin de vous » pour le propriétaire.
- Une création de connecteur dispose d’un budget de huit reprises, dont trois
  pour le même diagnostic. Une panne passagère du site ou une vérification
  interrompue est retentée pendant 12 heures, de 5 minutes à 1 heure d’écart,
  hors budget. Un budget épuisé se renouvelle après 24 heures.
- Un incident noté juste avant un redémarrage reprend au démarrage suivant.
- Une panne qui revient après une réparation ouvre un nouvel épisode de
  réparation.

**Enchaînement métier.** Une fois le premier import d’un fournisseur terminé, ADE
confie automatiquement le fournisseur à l’Agent Commandes puis à l’Agent
Factures (`supplier-arrival-handover.ts`). Ce passage est mémorisé et ne se
répète pas après un redémarrage. Tout changement de fournisseur relance aussi la
revue de Mon magasin par l’Agent Produits.

**Travail automatique.** Après chaque changement d’un fournisseur, ADE compare
son dernier import au précédent (`agent-auto-work-triggers.ts`) :

- un minimum, un franco, des frais ou un pas de commande modifié va à l’Agent
  Conditions, qui compare ces conditions publiées à la déclaration ;
- un prix catalogue modifié sur un produit acheté va à l’Agent Achats, qui en
  mesure l’effet sur la préparation ;
- un catalogue de plus de 48 heures, relu aussi sans nouvel import dès qu’il
  vieillit, ou des conditions de livraison absentes du connecteur (une fois par
  version des conditions publiées), va à l’Agent Fournisseurs. Il relève ces
  conditions en lecture ; seule une nouvelle version du connecteur, demandée
  depuis la fiche du fournisseur, les enregistre.

Ces tâches sont en lecture seule, au plus une par agent, fournisseur et jour, et
rien ne part tant que la limite d’usage de l’agent est atteinte. Le premier
import ne sert que de référence. La Vue d’ensemble porte un interrupteur
« Travail automatique » par agent, dont l’Agent Produits.

**Agents installés.** Assistant Pegolotti, Agent Connecteurs, Agent Connexions
fournisseurs, Agent Fournisseurs, Agent Commandes, Agent Factures, Agent
Produits, Agent Achats, Agent Conditions, Agent Veille, Suivi des prix
fournisseurs, Agent Recettes, Agent Stocks et Agent Trésorerie
(`src/shared/bots/bot-template-catalog/pegolotti.ts`).

**Garde-fou.** Les agents de l’application ne recompilent, ne réinstallent ni ne
redémarrent jamais Pegolotti. Quand un correctif de l’application est
nécessaire, ils le signalent.

**Ce qui reste au propriétaire.**

- Configurer une fois le compte IA et l’autorisation de partage valable pour
  tous les assistants ; changer de compte IA au besoin.
- Répondre aux demandes « Besoin de vous ».

## 3. Tout savoir d’un fournisseur

**Qui agit.** Les lecteurs du connecteur et les relevés planifiés.

**Ce qui est relevé.**

- Catalogue complet et historique des prix à chaque relevé. Les nouvelles
  catégories du portail sont découvertes à chaque relevé.
- Promotions courantes, avec leur couverture prouvée.
- Format, conditionnement, unité et base HT ou TTC observés.
- Minimums de commande en montant ou en quantité, pas de commande par produit,
  jours de livraison, heure limite et frais de port, lorsque le portail les
  publie.
- Panier ou brouillon de commande. Une sonde réversible ajoute une référence, la
  modifie, la retire puis restaure le panier initial, sans jamais envoyer de
  commande.
- Si le minimum de commande empêche la sonde d’atteindre le récapitulatif, le
  connecteur s’active avec un état honnête « récapitulatif non vérifié ».

**Preuves.** Les relevés et leur historique dans la base des fournisseurs, le
reçu de sonde panier restaurée, les conditions relevées avec leur source. Un
relevé en échec est retenté dans l’heure. Un catalogue de plus de 48 heures est
signalé sur la fiche du fournisseur.

**Ce qui reste au propriétaire.** Déclarer dans Fournisseurs ses propres
conditions négociées, par exemple une remise. Sans déclaration, le calcul des
paniers utilise les conditions relevées sur le portail.

## 4. Analyse produit par produit : commandes et factures

**Qui agit.** Le moteur d’import, l’Agent Commandes et l’Agent Factures.

**Commandes.**

- Toutes les pages de l’historique sont lues lorsque le portail le permet. La
  couverture (période, pages, complète ou partielle) est conservée et affichée
  sur la fiche du fournisseur et dans Mon magasin.
- La base HT ou TTC d’une ligne vient de la page de commande. Le prix unitaire
  est calculé depuis le total de ligne quand le portail ne l’affiche pas.
- Les commandes mensuelles regroupées ne sont pas comptées deux fois.

**Factures.** Trois canaux :

1. Le portail du fournisseur, quand le connecteur y a trouvé des PDF.
2. Le dossier surveillé « Factures reçues » du profil
   (`<profil>/pegolotti-ade/Factures reçues`). Pegolotti lit chaque PDF déposé,
   le range chez le fournisseur qui y figure et le déplace dans « Importées ».
   Les autres attendent dans « À classer ».
3. L’import manuel de PDF depuis la page Factures.

Quand le portail ne publie pas les factures, le moteur enregistre un motif
structuré : désactivées par le fournisseur, envoyées par e-mail, rubrique
introuvable, ou liens sans PDF. Une facture permet de reconstituer une commande
absente de l’historique en ligne.

**Ce qui reste au propriétaire.** Enregistrer dans « Factures reçues » les
factures reçues par e-mail, à la main ou par une règle de sa messagerie.
Pegolotti ne lit pas la boîte e-mail. Classer les PDF restés dans « À classer ».

## 5. Mon magasin central

**Qui agit.** L’Agent Produits, puis l’Agent Achats pour la préparation.

**Rapprochement.**

- À l’import des commandes ou des factures, un article existant est recherché
  avant toute création de fiche. Une identité commerciale attestée réutilise la
  fiche. Une correspondance incertaine devient un dossier d’achat de l’Agent
  Produits.
- Chaque article est revu dans sa propre conversation courte. La revue garde ses
  conclusions : seul un changement de ses propres preuves (nom, unité, clés
  d’achat, fournisseurs recherchés) la rouvre.
- Une fusion est journalisée et peut être annulée par l’action « Séparer ». Une
  séparation est définitive pour la consolidation automatique. Deux articles de
  poids ou de volume unitaire différents ne sont jamais fusionnés.
- La quantité par colis vient du lot publié ou du nom (« 33CL X24 ») quand le
  prix est celui du carton. Les prix se comparent alors au kilo ou au litre. Une
  conversion indéterminée n’est jamais inventée.
- La marque, la recette et le parfum distinguent les produits. Les formats et
  origines restent documentés sur leurs références.

**Règles détaillées du rapprochement.** Lors de l’import des commandes ou des factures reconstruites, les articles existants sont recherchés avant de créer une fiche. Une identité commerciale attestée réutilise la fiche existante ; une correspondance incertaine reste dans les dossiers d’achat de l’Agent Produits, qui décide du rattachement ou d’une nouvelle fiche avant sa création. Ces dossiers passent avant la revue exhaustive des catalogues, et une décision s’applique aux achats de même identité. L’agent compare aussi les fiches locales déjà présentes avant de rechercher des offres alternatives : chaque voisin confié exige une lecture et un résultat vérifié, fusion appliquée ou différence documentée. Cette comparaison conserve son reçu indépendamment des réserves de conversion et reprend lorsque les faits d’identité changent. La marque, la recette et le parfum distinguent les produits ; les formats, géométries d’emballage et origines restent documentés sur leurs références. La revue conserve un résultat métier et ses reprises après erreur ; une fin de tour Codex ne vaut pas une revue terminée. Les achats, historiques et choix explicites du restaurateur sont conservés. Une conversion de colis indéterminée ne doit pas être inventée pour permettre un rapprochement. Ce traitement utilise le même service métier sur les hôtes locaux et distants.

**Préparation des achats.** L’Agent Achats calcule la répartition d’une
préparation entre fournisseurs. Le calcul tient compte des minimums, des pas par
produit, des conditions de livraison et des remises déclarées. Le propriétaire
relit puis confirme le remplissage. ADE place alors les lignes dans les paniers
fournisseurs qui ont une écriture prouvée.

**Ce qui reste au propriétaire.**

- Donner une fois ses règles de remplacement entre produits.
- Trancher les exceptions présentées, groupées, dans Mon magasin.
- Séparer une fusion erronée.
- Confirmer le remplissage des paniers fournisseurs.

**Code de référence.** `src/main/pegolotti/restaurant-product-review-continuity.ts`,
`restaurant-product-merges.ts`, `restaurant-replacement-rules.ts`,
`restaurant-purchase-attested-pack.ts`, `gpt-basket-carts.ts`,
`src/main/startup/pegolotti-product-review.ts`. Ce traitement utilise le même
service métier sur les hôtes locaux et distants.

## 6. Autonomie, visibilité et design simple

**Où voir l’état.** La page **Vue d’ensemble** est la première entrée du menu,
en mode normal. Elle présente :

- **Ce qu’on attend de vous** : les demandes « Besoin de vous » de chaque agent ;
- **Ce qui bloque ou se relance** : les blocages et les reprises en cours ;
- **Ce qui tourne** : les relevés et les agents au travail ;
- **Compte ChatGPT** : le compte utilisé et le bouton pour en changer.

Le **Journal** regroupe les incidents en épisodes qui se ferment quand le
problème est réglé. Il distingue les relevés lancés au démarrage des relevés
manuels. Chaque blocage d’un agent ou d’un connecteur envoie une seule
notification au propriétaire, sur le bureau et sur le mobile jumelé, sauf si
les notifications sont désactivées : quota IA,
partage IA, question sans réponse, reprise abandonnée ou reconnexion
fournisseur. Les écrans suivent [STYLEGUIDE.md](STYLEGUIDE.md) et s’adressent au
propriétaire en le vouvoyant, avec des termes métier.

**Ce qui reste au propriétaire, par choix.** Pegolotti ne valide jamais seul une
commande et ne paie jamais. L’envoi de la commande et le paiement se font sur le
site du fournisseur.

## Gestes humains qui restent, par conception

| Geste                                                 | Pourquoi il reste humain                       |
| ----------------------------------------------------- | ---------------------------------------------- |
| Choisir un fournisseur et donner son portail          | Décision commerciale du restaurant             |
| Première connexion ou enregistrement des identifiants | Les identifiants appartiennent au propriétaire |
| Captcha et second facteur                             | Ils ne doivent pas être contournés             |
| Compte IA, changement de compte et partage            | Décisions de compte et de confidentialité      |
| Autorisations macOS                                   | Décisions du système, jamais simulées          |
| Panier non restauré par le moteur                     | Seul le propriétaire voit le vrai panier       |
| Factures reçues par e-mail                            | Pegolotti n’a pas accès à la messagerie        |
| Règles de remplacement et exceptions de Mon magasin   | Choix de cuisine du restaurant                 |
| Envoi de la commande et paiement                      | Engagement financier                           |

Tout autre arrêt est un défaut : il doit apparaître dans la Vue d’ensemble avec
sa cause, puis être corrigé dans le code.

## Vérifier le parcours

- Le scénario de création neuve (panier vide, quota épuisé puis reprise,
  question au coordinateur) tourne en CI avec un agent simulé.
- Les lecteurs de portail sont rejoués sur des captures anonymisées sous
  `src/main/pegolotti/portal-captures/`.
- L’essai réel sur profil vierge se fait hors écran, sans commande ni paiement,
  avec un contrôle du compte fournisseur après toute sonde panier. Son état et
  ses limites sont consignés dans [PEGOLOTTI-REPRISE.md](PEGOLOTTI-REPRISE.md).
