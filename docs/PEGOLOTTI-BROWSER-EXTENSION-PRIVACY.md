Politique publique de référence : [https://pegolotti-assistance.pegolotti.chatgpt.site/extension-chrome/confidentialite/](https://pegolotti-assistance.pegolotti.chatgpt.site/extension-chrome/confidentialite/). Vérifiée HTTP 200 le 5 décembre 2026.

EXTENSION CHROME

# Confidentialité de l’extension Chrome

Pegolotti ADE · Mon navigateur · Mise à jour le 5 décembre 2026

## Éditeur et périmètre

Cette politique concerne l’extension Chrome Pegolotti ADE · Mon navigateur, proposée par [Syntonomy](https://syntonomy.com). Pour toute question ou demande concernant vos données : [welcome@syntonomy.com](mailto:welcome@syntonomy.com).

Elle complète la [politique de confidentialité de l’application Pegolotti ADE](https://pegolotti-assistance.pegolotti.chatgpt.site/confidentialite/). Cette dernière décrit aussi les pages d’assistance et les services connectés de l’application.

## Fonctionnement

Après jumelage avec Pegolotti ADE sur le même ordinateur, l’extension permet d’utiliser dans Chrome les portails fournisseurs que vous autorisez individuellement. Les actions demandées dans ADE peuvent ouvrir ou réutiliser un onglet, lire le portail et effectuer les requêtes nécessaires au parcours, notamment pour le compte, le catalogue, les documents et le panier.

Votre connexion au portail reste dans Chrome. L’extension ne collecte pas votre historique général de navigation pour une autre finalité.

## Données utilisées

Selon le portail et l’action demandée, les données accessibles peuvent comprendre :

- Les adresses des pages et le contenu des sites fournisseurs autorisés, y compris les réponses HTML, JSON ou PDF aux requêtes.

- L’identité du compte client et les coordonnées présentes sur le portail ou dans les documents : noms, adresses, courriels ou références de compte.

- Les produits, références, prix, taxes, commandes, factures et montants, ainsi que l’état et le contenu du panier.

- Un jeton de jumelage, l’adresse locale d’ADE, un identifiant technique du navigateur, les états de connexion et de pause, l’origine d’un site en attente d’autorisation et des identifiants de commandes.

L’extension ne vous demande pas votre mot de passe fournisseur et n’utilise aucune API d’export de cookies. Chrome peut joindre les cookies de votre session aux requêtes adressées au portail ; l’extension ne copie pas ces cookies ni votre profil Chrome vers ADE.

Les observations du document affiché retirent notamment les champs de mot de passe, les champs cachés et les valeurs des formulaires. Ce filtrage ne constitue pas une anonymisation de toutes les données : les URL, documents et autres réponses du portail peuvent encore contenir des informations personnelles ou financières.

## Destinations des données et intelligence artificielle

Les requêtes au portail fournisseur utilisent HTTPS et sont reçues par ce fournisseur. Les résultats nécessaires au parcours sont transmis à l’application ADE locale par une liaison WebSocket sur l’adresse de boucle locale 127.0.0.1, protégée par un jeton de jumelage. Cette liaison est limitée à l’ordinateur ; il ne s’agit pas d’une liaison Internet chiffrée vers un serveur Syntonomy.

L’extension n’envoie pas directement ces contenus à un service d’analyse, de publicité ou de mesure d’audience Syntonomy. Elle ne transmet pas directement les résultats aux services d’intelligence artificielle.

Si vous utilisez un assistant dans ADE et autorisez le partage correspondant, les informations utiles à votre demande peuvent être transmises par ADE au fournisseur d’IA configuré, par exemple OpenAI, Google ou un autre fournisseur que vous avez choisi. La destination est identifiée dans ADE et le partage dépend de vos choix et de votre accord dans l’application. Les règles du service et du compte concernés s’appliquent ensuite, notamment pour la conservation et les transferts internationaux. Consultez la politique d’ADE et celle du fournisseur avant d’autoriser l’envoi.

## Autorisations Chrome

- Accès aux sites HTTPS, facultatif et accordé par site : accéder aux portails que vous choisissez. L’accès à un site peut être retiré dans Chrome ou dans l’extension.

- debugger : lire et piloter l’onglet fournisseur autorisé et y exécuter les requêtes du parcours ADE. Chrome peut afficher un indicateur de débogage pendant ces actions.

- storage : conserver localement le jumelage et les réglages, ainsi qu’un journal temporaire d’identifiants de commandes.

- alarms : reprendre la liaison avec ADE lorsqu’elle est interrompue.

- Accès à 127.0.0.1 : communiquer avec l’application ADE installée sur le même ordinateur.

## Conservation et vos contrôles

Le jeton de jumelage, l’identifiant du navigateur et les états de connexion sont conservés dans le stockage local de l’extension dans Chrome. L’extension n’ajoute pas de chiffrement à ce stockage. Un journal de session limité à 256 identifiants de commandes aide à éviter de rejouer une action ; il ne contient pas les documents ni les résultats métier.

Les contenus transmis à ADE peuvent être enregistrés dans le profil, les documents ou l’historique de l’application selon l’action effectuée. La déconnexion ou la désinstallation de l’extension ne supprime pas automatiquement ces données, celles du portail ou celles déjà reçues par un fournisseur d’IA.

Vous pouvez mettre le pilotage en pause, retirer l’accès à un site, déconnecter le navigateur ou désinstaller l’extension. La pause interrompt la liaison et retire le pilotage des onglets. La déconnexion efface le jeton local et demande sa révocation dans ADE lorsque la liaison est active ; vous pouvez aussi révoquer le navigateur depuis Connexions dans ADE.

Une action déjà reçue par le portail peut avoir produit son effet avant une interruption. Vérifiez le portail avant de relancer une action.

## Utilisation limitée des données

L’utilisation et le transfert des données par cette extension respectent la [Politique de données utilisateur du Chrome Web Store](https://developer.chrome.com/docs/webstore/program-policies/policies#limited_use), y compris les exigences d’utilisation limitée (Limited Use). Les données sont utilisées pour fournir les fonctions décrites ici et les opérations nécessaires à leur fonctionnement et à leur sécurité.

Ces données ne sont ni vendues, ni utilisées ou transférées pour la publicité personnalisée, l’évaluation de la solvabilité ou l’octroi de crédits. L’extension ne donne pas à Syntonomy un accès distant aux contenus de vos portails. Si vous choisissez d’envoyer des informations au support, seules les personnes habilitées à traiter votre demande les utilisent dans ce cadre, selon la politique d’ADE.

## Questions, demandes et mises à jour

Pour demander un accès, une correction ou une suppression concernant les données traitées par Syntonomy, écrivez à [welcome@syntonomy.com](mailto:welcome@syntonomy.com) en précisant votre demande. Les contrôles et contacts du portail, d’ADE ou du fournisseur d’IA restent applicables aux données qu’ils conservent. La politique d’ADE détaille les demandes relatives à l’assistance et les droits applicables.

N’envoyez pas de mot de passe, de jeton de jumelage ou de document fournisseur complet dans un premier message. Cette page est actualisée lorsque les pratiques de l’extension évoluent ; sa date de mise à jour figure en haut de page.

Contact Syntonomy

[welcome@syntonomy.com](mailto:welcome@syntonomy.com?subject=Confidentialit%C3%A9%20extension%20Pegolotti)

[Consulter l’assistance](https://pegolotti-assistance.pegolotti.chatgpt.site/support/)
