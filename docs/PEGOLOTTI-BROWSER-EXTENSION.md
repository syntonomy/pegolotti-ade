# Extension Chrome de Pegolotti ADE

## Fonction livrée et périmètre

Le mode Chrome relie l’application de bureau locale au profil Chrome dans lequel l’extension est installée. Les portails fournisseurs gardent leurs propres connexions : l’extension n’extrait ni ne transfère les cookies et ne demande pas la permission `cookies`. Le mode navigateur Pegolotti existant reste disponible. La comparaison injectée de l’ancien projet WinHub/Pegolotti ne fait pas partie de cette première version.

Le code source est dans `extensions/pegolotti-browser/`. L’ancien dépôt `syntonomy/extensions-winhub-pegolotti` sert de référence pour l’appairage, le suivi et la reprise ; cette extension utilise les outils métier et le profil d’ADE, sans ses anciens serveurs ChatGPT Site.

## Fabriquer et installer en développement

Depuis la racine, avec Node 24 et les dépendances du projet :

```sh
node config/scripts/browser-extension/package-pegolotti-browser-extension.mjs
```

Le script produit `.build/pegolotti-browser-extension.noindex/unpacked/` et `pegolotti-browser.zip` dans le même dossier. Le ZIP place `manifest.json` à la racine, comme le demande Chrome Web Store. Le popup réutilise les primitives Button, Input et Badge d’ADE, la police Geist, les couleurs light/dark et les tokens de `main.css`. Son JavaScript, son CSS, les scripts DOM et les images sont entièrement embarqués.

Dans `chrome://extensions`, activer le mode développeur puis charger le dossier `unpacked`. Ouvrir le menu de l’extension, coller le code fourni par ADE et connecter Chrome. Le code est un secret local à usage d’appairage ; ne pas le joindre aux captures ou aux journaux. Autoriser ensuite chaque origine fournisseur depuis le popup. Une autorisation manquante produit une demande visible ; relancer l’action depuis ADE après l’autorisation. Aucun geste fournisseur refusé n’est rejoué automatiquement.

Pour conserver l’ID attribué à un brouillon Chrome Web Store, exporter sa clé **publique** dans un fichier puis fournir les arguments `dossier-de-sortie fichier-de-clé-publique`. La clé privée ne doit jamais être ajoutée au dépôt ou au paquet.

## Liaison locale et exécution

Le code d’appairage est un objet JSON encodé en base64url :

```json
{
  "version": 1,
  "endpoint": "ws://127.0.0.1:PORT/pegolotti-browser",
  "token": "SECRET_D_APPARIAGE"
}
```

Seuls ce protocole, cette adresse loopback et ce chemin sont acceptés. Le service worker envoie `hello` avec le secret. ADE renvoie `ready`, l’identité de l’appareil et, au premier appairage, un nouveau jeton d’appareil. Les reconnexions conservent ce jeton. L’accès serveur reste limité à l’origine d’extension appairée et au profil ADE qui possède l’appareil.

Un heartbeat de 20 secondes et une alarme de reconnexion reprennent le transport. Le journal de session marque chaque commande avant son exécution. Après une coupure, un crash ou une annulation, vérifier le portail avant de demander une nouvelle action ; une mutation peut avoir déjà atteint le fournisseur même si son résultat n’est pas arrivé.

Le contrat des commandes est dans `src/shared/pegolotti-browser-extension.ts` :

| Commande   | Effet et résultat                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open`     | Retrouve un onglet de l’origine autorisée ou ouvre un onglet inactif ; retourne son ID et son URL.                                                                |
| `observe`  | Attend le chargement, lit un DOM rendu nettoyé dans un monde isolé ; retourne l’URL et le HTML borné.                                                             |
| `request`  | Exécute une requête GET ou POST de la même origine dans la session du portail ; refuse toute redirection, borne la réponse à 32 Mio et retourne son corps base64. |
| `evaluate` | Exécute l’expression fixe fournie par le processus principal d’ADE via CDP, uniquement sur un onglet déjà rattaché à la bonne origine.                            |

Le snapshot DOM est partagé avec le navigateur natif : `src/shared/pegolotti-supplier-rendered-document-script.ts`. Il exclut scripts, iframes, champs cachés et mots de passe, ainsi que les valeurs des champs. Les données de portail restent non fiables et passent ensuite les contrôles métier d’ADE. Les requêtes métier peuvent devoir lire une donnée de session à l’intérieur du navigateur pour fonctionner : cela ne donne pas une capacité d’export de cookies à l’extension.

`chrome.debugger` est attaché le temps de l’opération. Le cadre principal est contrôlé, puis `Page.createIsolatedWorld` crée le contexte d’exécution. Une navigation hors origine, le retrait d’une permission, la pause ou la déconnexion retirent le pilotage. `cancel` interrompt les commandes en attente et détache le debugger. La pause ferme aussi la liaison locale ; la reprise rétablit une connexion sans rejouer les commandes antérieures. La déconnexion retire le jeton local et demande sa révocation dans ADE. Un onglet fermé ou détaché ne donne pas le droit de réutiliser son ancien ID.

## Limites de cette première version

Les lectures compte/catalogue/factures et les opérations panier utilisent les routes et vérifications des connecteurs existants. Les aperçus et les observations réseau qui exigent encore une fenêtre native `WebContents` restent indisponibles tant que Chrome est connecté ; ADE le signale sans ouvrir une autre session à leur place. Quand Chrome est fermé ou l’extension déconnectée, ADE revient à son navigateur intégré : lectures, connexion quotidienne et reconnexion automatique depuis le coffre du système passent alors par la session Pegolotti du fournisseur, jusqu’au retour de Chrome. La modification du panier et l’ouverture de la commande restent dans Chrome et demandent de le rouvrir, pour qu’un même panier ne soit jamais réparti entre deux sessions. Les fournisseurs utilisant ces capacités devront recevoir une adaptation et une recette réelles avant d’être annoncés compatibles.

L’extension arrête le pilotage si un onglet quitte l’origine fournisseur autorisée, notamment pour un service d’identité distinct. Terminer alors la connexion dans Chrome, revenir au portail puis relancer sa connexion depuis ADE. Un portail protégé par un captcha ou une session expirée peut toujours demander une intervention dans le navigateur.

Le mode est enregistré par profil ADE. Un changement de mode ou un remplacement d’appareil est refusé pendant les opérations fournisseur et les connexions en cours. Après un changement, ADE invalide les anciens états de connexion et les intentions panier, conserve les comptes liés et exige une nouvelle vérification. La révocation reste disponible pour interrompre une liaison active.

## Canaux et plateformes

La liaison est conçue pour Chrome de bureau sur Mac, Windows et Linux. Le poste Chrome et l’application qui sert le bridge doivent être le même poste. Un hôte de calcul distant doit utiliser les outils métier du client local pour ce parcours ; un service distant ne doit pas interpréter son propre `127.0.0.1` comme celui de l’utilisateur. Chrome mobile ne charge pas cette extension ; les parcours mobiles existants gardent leurs capacités.

Les règles de `docs/DISTRIBUTION.md` s’appliquent aux trois distributions ADE. Le bridge réseau ne doit ni installer de programme auxiliaire hors sandbox ni réactiver de shell dans l’édition Mac App Store. L’application MAS possède déjà les entitlements réseau client et serveur, mais une recette signée de ce canal reste nécessaire. Les mises à jour d’ADE Store passent par le Store natif ; celles de l’extension publiée passent par Chrome Web Store. Aucun paquet d’un canal ADE ne doit être réutilisé pour un autre.

## Recette reproductible

Lancer les contrôles avec `ORCA_BACKGROUND_LAUNCH=1`, dans un profil Chrome jetable et headless, sans activer de fenêtre du bureau utilisateur. Fournir l’extension décompressée à Chrome for Testing/Chromium. Toute extension de permissions réservée à un fournisseur fictif doit rester dans la copie de recette.

La recette intégrée utilise un profil Chrome jetable, le vrai bridge ADE et un portail fictif. Elle vérifie notamment une session HTTPOnly déjà présente et injecte un doublon de transport pour vérifier qu’un POST ne se répète pas. Installer d’abord Chromium dans le cache de recette, puis lancer :

```sh
PLAYWRIGHT_BROWSERS_PATH=.build/pegolotti-browser-validation.noindex/browsers pnpm exec playwright install chromium --no-shell
PLAYWRIGHT_BROWSERS_PATH=.build/pegolotti-browser-validation.noindex/browsers ORCA_BACKGROUND_LAUNCH=1 node config/scripts/browser-extension/verify-pegolotti-browser-extension.mjs
```

Vérifier l’appairage, le remplacement du secret, la reconnexion, le refus d’une mauvaise origine d’extension, l’autorisation explicite du fournisseur, un onglet déjà connecté, l’ouverture inactive, l’observation rendue et la requête GET. Vérifier également POST sans rejeu après coupure, redirection refusée, taille limite, page changée, retrait d’accès, onglet fermé, pause, annulation et révocation. Les fournisseurs réels, leurs captchas et les fenêtres natives de permissions demandent une recette distincte et explicite. Une recette fictive ne qualifie pas un fournisseur réel.

## Dossier Chrome Web Store

Préparer la fiche **Pegolotti ADE · Mon navigateur**, catégorie Productivité, langue française, description cohérente avec les seules fonctions livrées. But unique proposé : « Relier les actions fournisseurs demandées dans Pegolotti ADE aux portails que l’utilisateur autorise dans Chrome. »

| Permission                | Justification à déclarer                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `debugger`                | Lire le portail rendu et exécuter les actions ADE sur l’onglet fournisseur autorisé, par Chrome DevTools Protocol. Le pilotage est retiré après l’opération ou dès une interruption. |
| `storage`                 | Conserver localement l’appairage, l’état de pause et les identifiants antirejeu de session.                                                                                          |
| `alarms`                  | Reprendre la liaison quand Chrome redémarre le service worker.                                                                                                                       |
| `http://127.0.0.1/*`      | Joindre exclusivement le bridge de l’application ADE installée sur ce poste.                                                                                                         |
| `https://*/*` optionnelle | Demander au moment du besoin l’accès à l’origine exacte de chaque fournisseur, sans permission générale accordée à l’installation.                                                   |

Déclarer le pilotage reçu d’ADE et son usage du Debugger API dans le dossier de revue. Les règles MV3 prévoient explicitement l’exécution distante par cette API ; cette exception ne couvre pas un interpréteur de scripts ajouté ailleurs. Il n’y a ni `eval` depuis un content script ni module JavaScript téléchargé.

Le compte développeur `welcome@syntonomy.com` est créé et les frais d’inscription Google ont été payés. La console confirme l’identité professionnelle **SYNTONOMY**, le compte et l’email de contact validés. L’extension 0.1.0, ID `nnllcpafjhihokdnmemealflalippgid`, a été soumise le 5 décembre 2026 avec sa fiche française, son icône, quatre captures, les déclarations de permissions et de données et les instructions de test. Google confirme **En attente d’examen**. La publication automatique après approbation est activée ; l’extension n’est pas encore publiée.

La politique dédiée est publiée sur [la page de confidentialité de l’extension](https://pegolotti-assistance.pegolotti.chatgpt.site/extension-chrome/confidentialite/), vérifiée HTTP 200 le 5 décembre 2026. `PEGOLOTTI-BROWSER-EXTENSION-PRIVACY.md` en conserve le texte de référence. Le popup la présente avant le bouton de connexion et décrit la transmission à ADE ainsi que l’usage éventuel par le fournisseur d’IA choisi et autorisé dans ADE.

Le dossier local `.build/pegolotti-chrome-store.noindex/` rassemble les textes de fiche, les justifications de permissions, la déclaration de code fourni via Debugger API, les catégories de données, les instructions de revue, une icône 128×128 et quatre visuels réels de démonstration aux tailles Store. La console actuelle ne présente pas de question séparée sur le code distant ; les expressions fournies par ADE et l’exception Debugger API sont expliquées dans la justification `debugger` et les instructions privées.

Le [compagnon ADE de revue](https://github.com/syntonomy/pegolotti-ade/releases/tag/chrome-review-0.1.0) fournit Lite 1.4.270, build 1.4.273, pour Mac Apple Silicon sous macOS 15 ou ultérieur. Il réutilise l’archive existante Developer ID déjà notariée et agrafée, sans nouvelle compilation, signature ou notarisation. Son SHA-256 est `46aa8b254f2e4ce1acbbf7e366e59cdead89c71854ff20371891da6aa4760c3e`, sa source ADE `738ad89f` et sa source d’empaquetage `e1d62dc`. Cette archive ne qualifie pas les modifications de sources ultérieures. La release stable et ses mises à jour restent distinctes de cette préversion de revue.

Le [guide de revue en anglais](https://pegolotti-assistance.pegolotti.chatgpt.site/extension-chrome/revue/) fournit le téléchargement et les étapes exactes. La recette du binaire extrait avec l’extension finale a vérifié le profil neuf sans compte IA, l’accès à Connexions, la génération du code, le jumelage réel, la pause, la reprise et la révocation. L’invite native d’autorisation de site n’a pas été acceptée en mode headless ; les parcours métier exigent toujours un connecteur compatible et un compte fournisseur autorisé. Les téléchargements standard 1.4.270 et Lite build 1.4.272 précèdent le bridge Chrome.

Décrire aux reviewers l’installation d’ADE, le parcours d’appairage, la demande d’accès fournisseur et un portail de démonstration isolé. Fournir un compte de test dédié si nécessaire, sans compte restaurant réel. Une première soumission peut rester privée ou non répertoriée pour la recette ; la publication publique est une étape distincte.

Références officielles consultées le 5 décembre 2026 :

- [Inscription et frais uniques](https://developer.chrome.com/docs/webstore/register)
- [Préparation du ZIP](https://developer.chrome.com/docs/webstore/prepare)
- [Fiche, captures et icônes](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)
- [Permissions et confidentialité](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [Traitement local des données à déclarer](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Politiques MV3 et vérification en deux étapes](https://developer.chrome.com/docs/webstore/program-policies/policies)
- [Statut de l’éditeur](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq)
- [Debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- [WebSockets et service workers](https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets)
- [Guide officiel Local Network Access](https://docs.google.com/document/d/1QQkqehw8umtAgz5z0um7THx-aoU251p705FbIQjDuGs/edit)

Le guide LNA indique actuellement que les extensions disposant des host permissions nécessaires peuvent joindre le réseau local. Le transport doit toutefois être vérifié sur les versions Chrome livrées : le [signalement Chromium 568041947](https://issuetracker.google.com/issues/568041947) documente un cas de prompt loopback depuis un service worker. Ne pas désactiver les protections réseau de Chrome pour livrer l’extension.
