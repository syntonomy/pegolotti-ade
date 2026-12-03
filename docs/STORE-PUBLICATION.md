# Dossier de publication Pegolotti ADE

Le dossier réutilisable est dans [`resources/pegolotti/store-publication/`](../resources/pegolotti/store-publication/). Il prépare les fiches ; aucun fichier ne soumet ni ne publie une application. Les capacités et commandes de compilation restent définies dans [DISTRIBUTION.md](DISTRIBUTION.md).

La fiche Apple connue est [Pegolotti ADE, 6842300087](https://appstoreconnect.apple.com/apps/6842300087/distribution), en français et gratuite. Le compte développeur entreprise Microsoft Syntonomy existe ; son état de vérification doit être actualisé. La fiche Microsoft n’est pas encore réservée. Le nom, le prix et les catégories Microsoft proposés dans les textes ne sont pas une réservation ni une décision enregistrée.

## Contenu maintenu dans Git

| Fichier                                        | Rôle                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| `publication-manifest.json`                    | État, faits connus, questions exactes et recette requise par canal      |
| `apple/fr-FR.json`, `apple/en-US.json`         | Nom, sous-titre, description, mots-clés et notes Apple                  |
| `microsoft/fr-FR.json`, `microsoft/en-US.json` | Description, résumé, fonctions, mots-clés et notes Microsoft            |
| `requirements.json`                            | Limites et liens officiels vérifiés le 3 décembre 2026                  |
| `screenshots.json`                             | Six scènes, légendes, descriptions accessibles et formats par OS/locale |
| `privacy-data-map.json`                        | Flux observés, sources et décisions de déclaration encore inconnues     |
| `review-guide.fr.md`, `review-guide.en.md`     | Parcours de revue et limites des éditions                               |
| `private-overlay.template.json`                | Modèle vide à copier dans un emplacement privé                          |

Le lancement est prévu en France, en français uniquement (`fr-FR`). Les textes anglais restent une traduction technique facultative, non activée ; ils ne sont pas requis pour la publication. Le guide de revue et les captures français sont prioritaires. Les notes de mise à jour restent `null` pour la première soumission. Pour une mise à jour ultérieure, passer `submissionKind` du canal à `update`, renseigner `whatsNew` avec les changements réellement livrés et remplacer les brouillons `futureUpdateNotesDraft`.

Les allégations sont limitées aux fonctions présentes dans les sources : factures PDF, références et prix documentés, produits, stocks déclaratifs, recettes, trésorerie saisie, assistants et missions. Elles ne promettent ni connexion universelle aux fournisseurs, ni économie garantie, ni comptabilité ou caisse fiscale certifiée.

## Informations privées

Copier `private-overlay.template.json` vers `.build/pegolotti-store-publication.noindex/private-overlay.json` et remplir cette copie uniquement. Le modèle versionné conserve les valeurs inconnues à `null`. Les données de revue ne doivent pas entrer dans le paquet distribué.

`fieldValues` reçoit les réponses par identifiant de `requiredFields` ou `optionalFields`. Les coordonnées de revue et les décisions éditoriales sont privées. Pour `review_demo_access`, noter seulement que l’accès autorisé et pérenne a été fourni directement dans les champs privés du Store ; ne pas conserver les mots de passe dans l’overlay. Les certificats, clés API, jetons et justificatifs d’identité restent dans leurs systèmes d’accès habituels.

Le champ `microsoft_license_terms` est facultatif. Il peut rester vide si les conditions standard Microsoft sont retenues, ou contenir un texte personnalisé ou son URL. Son absence ne bloque pas la validation ; aucun choix juridique n’est confirmé par le dossier. Les licences et notices tierces restent à conserver. [Conditions supplémentaires Microsoft](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-additional-information#additional-license-terms).

Le champ requis `microsoft_capabilities_submission` identifie le manifeste du paquet final qualifié, ses empreintes, la justification complète de chaque capacité restreinte déclarée et les notes de test. Microsoft détecte ces capacités à l’envoi des paquets et demande leur justification dans `Submission options`. Ses testeurs décident pendant la certification si leur utilisation est acceptée. Le champ facultatif `microsoft_capabilities_approval` conserve cette décision lorsqu’elle est reçue ; il reste inconnu auparavant, sans bloquer « prêt à soumettre » ni valoir acceptation. Un refus impose de corriger la soumission avant publication. [Déclaration des capacités restreintes](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/app-capability-declarations#restricted-capabilities), [options de soumission et décision pendant la certification](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/manage-submission-options#restricted-capabilities).

`release` identifie la version exacte, le commit source et le commit pour lequel les textes ont été revus. `packages` contient le chemin privé, le SHA-256, l’architecture et le canal du paquet effectivement qualifié. Une nouvelle compilation doit renouveler ces références.

`qualification.apple` et `qualification.microsoft` reprennent les identifiants de recette. Une entrée ne devient `passed` qu’avec une preuve locale existante pour le paquet concerné. `privacyReview` lie la revue des flux et décisions de confidentialité à sa preuve privée. Le validateur contrôle leur présence ; il ne certifie pas leur véracité ni les réponses du responsable de publication.

## Captures à produire

Les images restent dans `.build/pegolotti-store-publication.noindex/{version}/captures/{platform}/{locale}/`. Utiliser un profil de démonstration entièrement fictif et lancer l’application en arrière-plan avec `ORCA_BACKGROUND_LAUNCH=1`, puis capturer le renderer masqué par Playwright CDP. Ne pas réutiliser le profil habituel, ses conversations, documents ou captures.

| Scène                                                   | Nom de fichier     |
| ------------------------------------------------------- | ------------------ |
| Assistant avec un échange réel sur des données fictives | `01-assistant.png` |
| Facture PDF fictive importée                            | `02-factures.png`  |
| Références et prix documentés fictifs                   | `03-catalogue.png` |
| Produits du magasin                                     | `04-magasin.png`   |
| Comptages et capacités de stock                         | `05-stocks.png`    |
| Carte et fiche recette                                  | `06-recettes.png`  |

Apple accepte des captures Mac en 16:10 de **1280×800, 1440×900, 2560×1600 ou 2880×1800**, en PNG/JPEG, de 1 à 10 images. La cible de ce dossier est un PNG RGB opaque de 2880×1800. [Spécifications Apple](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/).

Microsoft Desktop demande un PNG d’au moins **1366×768**, inférieur à 50 Mo, avec 1 à 10 images ; la cible est 1920×1080. Les légendes ne dépassent pas 200 caractères. Ces captures doivent provenir du paquet Windows. Ne pas ajouter de messages marketing ou de logos aux images. [Spécifications Microsoft](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images).

Le jeu de six scènes est notre objectif de livraison, distinct du minimum d’une capture demandé par chaque Store. En mode `--release`, le validateur demande les six scènes des locales sélectionnées. Une scène absente, une réponse IA fabriquée, un import non abouti ou un rendu issu de l’autre OS ne constitue pas une capture prête.

Renseigner les captures réelles dans `screenshots` de l’overlay sous `macos/fr-FR`, `macos/en-US`, `windows/fr-FR` ou `windows/en-US`. Chaque entrée reprend `screenshotEntryTemplate` : `sceneId`, fichier, SHA-256, version, commit, canal, locale, système, méthode de capture, revue visuelle et données fictives confirmées.

## Régénérer les captures après une évolution

Le pilote commun est [`capture-store-publication.mjs`](../config/scripts/desktop-distribution/store-publication/capture-store-publication.mjs). Son contrat de spécification est dans [`store-publication-runtime.mjs`](../config/scripts/desktop-distribution/store-publication/store-publication-runtime.mjs). Fournir des chemins absolus, la version, le commit des cinq sorties compilées, le canal, l’architecture, `locales: ["fr-FR"]` et `theme: "light"`. Les images et reçus restent dans `.build/pegolotti-store-publication.noindex/{version}/`.

```sh
ORCA_BACKGROUND_LAUNCH=1 node config/scripts/desktop-distribution/store-publication/capture-store-publication.mjs \
  --spec=/chemin/absolu/vers/capture-spec.json
```

Sur Mac, compiler d’abord l’édition de développement signée avec `pnpm build:mac:store --development`. Utiliser `runtimeKind: "packaged-development"`, son exécutable et l’empreinte de l’archive exacte de cette application. Cette archive de recette n’est pas le paquet `.pkg` à téléverser à Apple. Le parent `profilePath` doit être un dossier neuf nommé `*.noindex`, directement sous `~/Library/Containers/com.pegolotti.ade/Data/Library/Application Support/`.

Le mode Mac `seed-and-capture` prépare le profil puis réalise les captures. `seed-only` permet de préparer les données séparément ; `capture-owned` reprend ensuite ce même profil, avec son marqueur, sa version et son commit. Le pilote utilise des instances masquées dans le sandbox pour créer et transférer les seuls fichiers fictifs possédés. Il ferme le profil avant le peuplement fournisseur et avant toute copie de base de données. Il ne modifie aucune permission de macOS. Une préparation existante n’est pas écrasée ; après une modification des sources, utiliser un nouveau profil et la nouvelle compilation.

Sur Windows, le workflow [`pegolotti-store-captures.yml`](../.github/workflows/pegolotti-store-captures.yml) construit les sorties du canal et prépare une racine d’application avec `prepare-store-publication-preview.mjs`. La spécification ajoute `runtimeKind: "compiled-store-preview"`, `compiledOutputDirectory`, `mainEntry` et `previewPackageRoot`. Les cinq preuves de compilation et l’inventaire des ressources sont vérifiés avant le lancement. Le workflow enchaîne le semis public, la fermeture, le semis fournisseur puis `capture-owned`. Cette prévisualisation produit de vrais rendus Windows ; elle ne constitue ni un AppX signé, ni une installation Store, ni une qualification WACK.

Les produits, comptages et recettes passent par les API publiques. Le PDF et les références fournisseur fictifs passent par les services de lecture, d’analyse et de stockage existants, hors connexion fournisseur. Le pilote ne fabrique aucune réponse d’assistant : cette scène attend une conversation réellement autorisée. Le rapport CSV et l’import de recette PDF facultatif qualifient leurs API, sans valider les sélecteurs natifs. Les captures restent des brouillons jusqu’à leur revue visuelle et leur rattachement à la livraison exacte ; la relation entre la compilation de recette et le paquet soumis doit être documentée.

## Contrôler le dossier

Depuis la racine du dépôt, avec Node 24 et les dépendances installées :

```sh
node config/scripts/desktop-distribution/store-publication/validate-store-publication.mjs
```

Le mode brouillon vérifie les fiches françaises et les références aux sources ; il liste les champs et preuves manquants sans inventer leur valeur. Il réussit lorsque les fichiers préparés sont valides, même si `readyForSubmission` reste `false`.

```sh
node config/scripts/desktop-distribution/store-publication/validate-store-publication.mjs \
  --release \
  --channel=apple \
  --locales=fr-FR \
  --private-overlay=.build/pegolotti-store-publication.noindex/private-overlay.json \
  --report=.build/pegolotti-store-publication.noindex/apple-validation.json
```

Le mode livraison refuse les éléments manquants pour le canal et les locales choisis. Pour Windows, utiliser `--channel=microsoft`. La locale `fr-FR` est la seule requise pour le lancement. Ne sélectionner `en-US` que pour une éventuelle livraison ultérieure expressément demandée. Le validateur contrôle les longueurs, les octets UTF-8 des champs Apple concernés, les limites de mots-clés, les empreintes des paquets et PNG, les dimensions, l’opacité, les références de provenance et la présence des preuves. Il ne transmet rien. Les valeurs privées ne figurent pas dans les rapports ou les logs.

L’overlay et les rapports situés dans le dépôt sont refusés en dehors de `.build/`. Un emplacement privé extérieur au dépôt est également accepté. Les images doivent être inspectées visuellement ; une dimension correcte ne suffit pas à valider leur contenu.

## Compléter les consoles des Stores

1. Finaliser les coordonnées de revue, territoires, droits et accès de démonstration autorisés. Ne pas redemander les faits déjà connus comme la gratuité de la fiche Apple.
2. Réserver la fiche Microsoft **MSIX/AppX** depuis le compte entreprise existant, après confirmation de sa vérification et recopier exactement les identités de `Product identity`. Renseigner les variables décrites dans [DISTRIBUTION.md](DISTRIBUTION.md). Les identités ne se déduisent pas du nom de l’application. [Démarrage Microsoft](https://learn.microsoft.com/en-us/windows/apps/publish/get-started), [identité du produit](https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details).
3. Construire et qualifier le paquet final du canal. Pour Apple, exécuter les parcours dans un vrai sandbox ; pour Windows, qualifier l’AppX sur Windows et exécuter WACK. Garder les empreintes et les rapports. Préparer ensuite la justification de chaque capacité restreinte du manifeste Windows final et les notes de test ; l’approbation Microsoft sera une décision de certification.
4. Compléter les questionnaires d’âge Apple et IARC selon les capacités accessibles. Le public professionnel et le catalogue ne permettent pas d’inventer une note. [Apple](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating/), [Microsoft](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/age-ratings).
5. Revoir la confidentialité à partir de `privacy-data-map.json`, des paramètres des services réellement proposés et de leurs règles de conservation. Valider chaque type, finalité, lien au compte et usage de suivi. Apple inclut les partenaires et définit la collecte par le traitement hors appareil au-delà de la requête immédiate. [Déclarations Apple](https://developer.apple.com/app-store/app-privacy-details/).
6. Vérifier l’information et le consentement avant partage avec un tiers IA, ainsi que le refus et le retrait. Dans Microsoft, déclarer également l’IA générative et le moyen de signalement des contenus inappropriés. [Apple 5.1.2(i)](https://developer.apple.com/app-store/review/guidelines/), [Microsoft 10.5 et 11.16](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies).
7. Confirmer le statut DSA dans Apple et les coordonnées requises si diffusion UE ; déterminer la conformité export du paquet complet. Ne pas présumer une exemption à partir du seul usage HTTPS, car les moteurs et bibliothèques sont embarqués. [Statut DSA](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/), [conformité export](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/).
8. Copier les textes dans les brouillons, joindre les vraies captures, les documents fictifs et le guide de revue. Les identifiants de test vont exclusivement dans les champs privés du Store. Réserver la diffusion aux systèmes et architectures réellement qualifiés.
9. Refaire le contrôle `--release` avec les preuves exactes. L’envoi, les attestations et la publication finale restent des actions distinctes du dossier préparé. Un résultat local valide n’est pas une acceptation Apple ou Microsoft.

## Maintenance

Conserver une seule base commune ; une nouvelle interface met à jour les captures des canaux concernés depuis le même code. Réviser les textes quand les capacités changent et refaire l’inventaire lors de l’ajout d’un fournisseur, d’un assistant, d’une collecte, d’un transfert, d’une permission ou d’une automatisation.

Les limites des consoles peuvent évoluer : vérifier les sources officielles avant une future soumission et actualiser la date de `requirements.json`. Les fichiers publiés et les données de revue uniques restent identifiés ; ne nettoyer que les sorties reproductibles et doublons conformément à [AGENTS.md](../AGENTS.md).
