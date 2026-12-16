---
name: pegolotti-connecteur-panier
description: >-
  Qualifier et intégrer le panier ou le brouillon de commande de chaque fournisseur
  Pegolotti, même présenté comme nouvelle commande, puis vérifier sa réversibilité.
---

# Qualifier la préparation de commande

Examine ce parcours pour toute création ou complétion de fournisseur. Cherche le
panier, mais aussi les écrans « nouvelle commande », « passer commande » ou de
préparation. Lis le formulaire et les scripts réellement référencés : première
écriture, identifiant et statut relus, modification ou retrait des lignes, conditions
de commande et geste distinct qui transmet la commande finale. Le nom de l’écran,
un numéro attribué ou l’absence de méthode panier dans un lecteur ne prouve pas
qu’une commande a été envoyée ni qu’un brouillon est indisponible.

À l’ajout initial, ADE exige cette qualification avant de valider la découverte.
Si l’examen de la navigation, du compte et des parcours de préparation ne trouve
aucun panier ni brouillon, consigne ta conclusion avec
`observer_portail_fournisseur({commande:{classification:"absent",sources:["/chemin-lu-dans-cette-tâche"],raison:"résultat de l’examen"}})`.
Utilise `classification:"envoi-direct"` si les sources montrent que le premier ajout
transmet directement une commande. ADE relit les sources authentifiées citées et
enregistre ta revue, sans effectuer cette écriture. Une erreur de lecture ou un
moteur incomplet reste un blocage à corriger ; ce n’est pas une absence de panier.

Si le brouillon reste modifiable et si l’envoi final est distinct, réutilise les
rôles `cart`, `cartChange`, `orderConditions` et le checkout du contrat existant.
Dans un manifeste V1, déclare alors `orderEntry:"direct-order"` : ADE présente ce
brouillon comme un bon de commande et n’active le connecteur qu’avec la même valeur
dans la preuve de recette. Sans ce champ, le panier reste un panier classique.
Pour un manifeste V1/V2, teste d’abord les scripts sur fixtures, puis demande
`tester_manifeste_connecteur({etape:"portail",manifeste,panierReel:true})`.
La sonde native conserve et rétablit l’état initial complet. Un brouillon créé par
la sonde doit disparaître si aucun brouillon n’existait avant ; un brouillon
préexistant appartient au compte et doit être conservé.

Avec Easy CMD, appelle `observer_portail_fournisseur({commande:true})`. Cette lecture
qualifie le formulaire éditable, les routes de ses scripts et l’action finale
séparée. Appelle ensuite `observer_portail_fournisseur({activer:"easycmd"})` : ADE
réutilise son moteur de panier et exige une sonde réelle restaurée avant activation.
Le reçu natif `orderEntry:"editable-draft"` avec `orderDraft.cart.restored:true`
atteste cette étape. Il ne faut ni livrer un JSON V4, ni annoncer une fixture native
comme preuve d’un test réel. « Vérifier et compléter » peut mettre à jour le même
connecteur actif ; sa destination, son compte et ses données importées restent liés
à la réparation native.

Sur un portail JavaScript, le protocole du panier se lit dans `pageRendue` : les
`responses` de la page du panier et de la recherche donnent la méthode, le chemin,
le `requestBody` et la réponse de la lecture du panier, de sa pagination et des
appels du site ; les scripts du site (`script`, `recherche`) donnent la première
écriture et sa restauration. `commande:true` ne qualifie que le formulaire de
commande intégré qu’ADE reconnaît ; ailleurs, décris ce protocole dans le programme.

Si la première écriture transmet directement la commande, garde la préparation
locale possible et le passage officiel pour le geste engageant. Une action inconnue
ou une capacité du moteur manquante reste bloquante : relève la source et le
diagnostic, puis poursuis la correction autorisée. Aucune commande finale ni aucun
paiement ne fait partie de la découverte, des fixtures ou de la sonde.

La restauration non confirmée impose l’arrêt des écritures et le blocage natif de
reprise. Un import catalogue ou documentaire réussi ne remplace jamais la preuve
du panier ; conserve leurs résultats séparément dans le même workflow.
