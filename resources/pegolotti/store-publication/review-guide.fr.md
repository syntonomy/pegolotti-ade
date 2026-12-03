# Guide de revue Pegolotti ADE

Ce guide accompagne le paquet précis identifié dans le dossier de qualification. Il ne prouve pas qu’un parcours a été exécuté. Compléter les accès privés et joindre les documents fictifs avant envoi au Store.

## Édition examinée

- **Mac App Store** : édition Lite dans le sandbox Apple, macOS 15 minimum. Les moteurs nécessaires sont intégrés. Les mises à jour viennent de l’App Store. L’accès aux dossiers est accordé dans le sélecteur macOS ; le profil du téléchargement direct n’est pas repris automatiquement.
- **Microsoft Store** : application de bureau Windows x64, Windows 10 version 2004 / build 19041 minimum selon le manifeste actuel. L’application s’exécute avec les droits de l’utilisateur. Les mises à jour viennent du Microsoft Store.

Le bureau métier est principalement en français. Aucune connexion fournisseur ou assistant ne doit apparaître opérationnelle sans être effectivement configurée.

## Parcours local avec données fictives

1. Ouvrir Pegolotti sur le profil de revue neuf. Vérifier que le bureau répond et que les modules sont accessibles. Les listes initialement vides sont normales.
2. Dans **Factures**, importer le PDF fictif joint en choisissant le fournisseur prévu pour cet exemple. Vérifier le fichier enregistré et son statut. L’import du PDF et l’analyse par un assistant sont des étapes distinctes.
3. Consulter **Catalogue** et **Magasin** après chargement du jeu fictif fourni. Vérifier les références, les unités et les sources de prix effectivement présentes ; les valeurs inconnues doivent rester signalées comme inconnues.
4. Dans **Stocks**, enregistrer un comptage fictif et consulter sa reprise. Dans **Trésorerie**, renseigner le disponible et la réserve de démonstration ; ces valeurs sont déclaratives, sans liaison bancaire annoncée.
5. Dans **Carte et recettes**, consulter ou créer la carte et la fiche fictives. Un coût incomplet ne doit pas être présenté comme un coût calculé complet.
6. Créer une **Mission**, choisir un dossier ordinaire sans dépôt Git et vérifier l’accès aux fichiers. Sur Mac Store, le choisir dans le sélecteur système.
7. Effectuer l’export prévu dans le jeu de recette et ouvrir le fichier résultant. Le rapport CSV de caisse est un rapport de **simulation** ; ce module ne constitue pas une caisse fiscale certifiée.
8. Fermer puis relancer l’application. Vérifier la conservation des données et la restauration des accès accordés au dossier. Tester l’annulation du sélecteur et un chemin refusé sur le sandbox Apple.

## Assistant connecté et autorisations

L’Assistant Pegolotti utilise un fournisseur d’IA générative. L’exécution locale du moteur ne signifie pas que le modèle traite les données sur le poste. Une connexion Internet et un compte compatible sont nécessaires pour ce parcours ; les conditions ou frais du fournisseur sont distincts du prix de l’application.

Les identifiants de revue et les instructions de connexion sont à renseigner dans les champs privés du Store. Ne pas utiliser un compte ou des documents du restaurant habituel. Ne pas copier de mot de passe dans le dépôt, le paquet, les captures ou les journaux.

1. Lire l’information sur le destinataire des messages et du contexte avant le premier envoi. Tester le refus et vérifier qu’aucune demande ne part alors.
2. Autoriser la fonction avec l’accès de démonstration fourni. Envoyer une demande limitée aux données fictives et vérifier qu’une réponse réelle est reçue.
3. Vérifier une action métier qui demande l’autorisation prévue, son résultat et son périmètre. Ne pas confirmer de commande réelle, achat, envoi d’email ou modification de compte pendant la revue.
4. Retirer l’accès et vérifier que les demandes concernées sont arrêtées ou redemandent l’autorisation. Examiner séparément les comptes Google, portails fournisseurs, dictée distante et jumelages s’ils sont proposés.
5. Signaler une réponse IA inappropriée au développeur par le parcours d’assistance disponible. Joindre seulement un extrait anonymisé et les étapes nécessaires.

Les assistants peuvent produire des erreurs. Les contenus, montants, quantités et actions demandent une vérification par l’utilisateur.

## Points propres aux Stores

Le Mac Store ne propose pas de terminal local interactif, de contrôle des autres applications, de téléchargement de moteurs exécutables ni d’installation d’extensions externes. Le bureau Windows conserve ses capacités de bureau ; les restrictions Apple ne lui sont pas appliquées par défaut. Les deux Stores excluent l’installateur externe de maintenance et l’updater du canal direct.

La qualification Windows doit couvrir les protocoles, associations de fichiers, processus de fond, fichiers externes et la désinstallation, puis le Windows App Certification Kit. Une compilation Windows réussie sur CI ne remplace pas ces vérifications.

## Assistance et confidentialité

- Assistance et signalement : https://pegolotti-assistance.pegolotti.chatgpt.site/support/
- Confidentialité : https://pegolotti-assistance.pegolotti.chatgpt.site/confidentialite/
- Contact public : welcome@syntonomy.com

Les coordonnées personnelles de revue ne sont pas celles de ce document. Elles sont fournies séparément à Apple ou Microsoft.
