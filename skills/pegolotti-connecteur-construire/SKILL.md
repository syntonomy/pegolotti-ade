---
name: pegolotti-connecteur-construire
description: >-
  Construire ou corriger le manifeste et les lecteurs déterministes d’un connecteur
  fournisseur natif Pegolotti à partir de parcours observés. Utiliser après
  l’inventaire du portail, avant ses recettes fictive et réelle.
---

# Construire les lecteurs du connecteur

## Prérequis

Lis `consulter_contrat_connecteur({etape:"construire"})` et son schéma courant.
L’inventaire doit distinguer les données disponibles, les impossibilités prouvées et
les inconnues. En réparation, pars du manifeste actif fourni par ADE ; conserve son
identité, le compte et les capacités hors du défaut concerné.

ADE conserve les sources lues dans la session native. Le premier brouillon rattache
`routes.catalogue` à la source effectivement observée et ouvre les prérequis
correspondants ; tu peux donc préparer ce brouillon après l’inventaire même si le
suivi attend encore ce rattachement. Enregistrer un brouillon ne valide aucun test.

Le premier appel à `tester_manifeste_connecteur({etape:"fictive",manifeste,tests})`
enregistre ce brouillon. Si le résultat attend encore une source de découverte,
retrouve-le avec `consulter_contrat_connecteur({brouillon:true})`, observe les sources
manquantes des rôles déclarés, puis reprends le test. Un prérequis manquant ne prouve
ni l’échec du lecteur ni la réussite de la recette.

## Construction

Réutilise les lecteurs natifs vérifiés. Adapte les projections au format observé ;
ajoute un rôle `programs` seulement lorsqu’il faut compléter ces lecteurs. Le contrat
décrit `account`, `catalogue`, `offer`, `orders`, `invoices`, `cart`, `cartChange` et
`orderConditions`, leurs sorties et le broker disponible. Aucun accès Node, import,
shell ni réseau libre n’est admis. En Lite, les programmes fournisseur sont interdits :
utilise les capacités déclaratives admises ou indique précisément la capacité moteur
manquante, sans proposer de contournement.

Pour chaque lecteur, conserve les liens de preuve : identifiants de références et
variantes, catégories, pagination, prix et base fiscale. Couvre toutes les pages et
catégories observées ; ne présente pas un échantillon comme catalogue complet.
Déclare dans `reads` les dépendances supplémentaires, y compris les XHR/fetch de
lecture requis par `broker.render`. Une route doit avoir été lue pendant la découverte
et rester dans le périmètre du contrat : le programme livré lit en GET, avec les
cookies de session, les adresses déclarées dans `programs.<rôle>.reads` sur l’origine
du manifeste ou ses `linkedOrigins` (même domaine). Seuls les noms de connexion,
d’écriture ou de validation y restent fermés. Une adresse sur un autre domaine, ou une
API qui exige un en-tête `Authorization`, n’est pas lisible par le programme livré :
livre les autres capacités, déclare celle-ci indisponible et rends son adresse exacte.

Une projection DOM bornée peut masquer le lien de suite situé en fin d’une page
longue. Dans ce cas, vérifie la pagination dans la réponse complète disponible,
en conservant les contrôles d’origine, de chemin et de progression du curseur.
Compare les plages ou compteurs publiés aux références lues : un écart inexpliqué
reste incomplet, même si la projection ne montre aucun lien suivant. Ajoute une
fixture longue dont le lien de suite apparaît après le contenu projeté, puis une
dernière page cohérente, pour vérifier ce cas avant la lecture réelle.

Applique les missions `commerce` et `promotions` au lecteur : enrichis chaque fiche
lorsque ses données utiles ne sont pas dans les listes. Ne limite pas la sortie au
nom et au prix principal si d’autres tarifs, formats, conditionnements ou unités
sont publiés. Les champs du schéma courant doivent traverser la recette et
l’import ; les placer dans une propriété non admise ne les conserve pas.

Pour plusieurs fiches HTTP indépendantes, utilise `broker.readMany(chemins)` par
lots d’au plus 12 chemins du site : le moteur effectue au plus trois GET à la fois
et rend les réponses dans l’ordre des chemins. Les autorisations et budgets de
`broker.read` restent applicables à chaque lecture. Le programme reste synchrone ;
`Promise.all` n’est pas disponible. Garde `broker.read` pour une dépendance dont le
chemin exige le résultat de la lecture précédente et `broker.render` pour le DOM
rendu. Teste le rattachement de chaque réponse à sa référence et ses variantes.

Déduplique les chemins identiques dans une invocation sans perdre leurs produits.
La VM repart à chaque page ; une variable globale ne conserve donc pas les fiches
déjà lues. Le curseur natif PrestaShop décrit la catégorie et la page, pas un
registre cumulatif d’identifiants. Ne retire pas une catégorie ou ses fiches pour
éviter une relecture si sa couverture par une autre source n’est pas démontrée.

Les libellés peuvent être fragmentés par le HTML : `C<span>onditionnement</span>`
ou des espaces entre leurs fragments ne doivent pas faire disparaître ce champ.
Teste ces structures dans une fixture : garde le format et le conditionnement
séparés, sans absorber le second libellé dans la valeur du premier. Conserve leurs
valeurs brutes même si elles sont incohérentes, puis applique la mission `commerce`
pour leur interprétation et l’unité de prix.

Ajoute une fixture négative (`expectedFailure:true`) où le conteneur produit manque : sans marqueur de
catégorie vide vérifié, le lecteur doit refuser ce format plutôt que retourner une
liste vide. Une page de connexion ou un format inconnu ne prouve pas une absence de
produits. Si une catégorie réellement vide a été observée, ajoute sa fixture
positive avec son marqueur et son message ou compteur ; le parcours continue alors
vers les autres catégories. Sinon, ne cherche pas à imposer une catégorie vide
réelle et n’invente pas son marqueur pour réussir le test.

Charge `consulter_contrat_connecteur({mission:"quantites"})` pour examiner les
attributs produit/panier, les API, les contrôles du thème et les refus du serveur.
Extrais minimum et pas de sources distinctes lorsque le portail les distingue.
Sans règle spéciale détectée après cette procédure, conserve les champs observés
inconnus et utilise les quantités unitaires usuelles ; leur absence ne bloque pas
le connecteur. Conserve séparément les `orderRequirements` globaux,
par catégorie, groupe de produits ou mode de retrait/livraison réellement établi.
Ne traite pas un minimum produit comme minimum de commande. Pour une catégorie,
calcule le courant seulement depuis des appartenances vérifiées ; l’égalité avec le
total du panier n’établit pas cette appartenance. Conserve unités, devise et base HT
ou TTC ; un montant inconnu ne vaut pas zéro.

Une condition observée avec une portée `unknown` garde son identifiant, sa source,
son minimum et son unité. Tu peux préciser sa portée en `cart` ou en catégorie
seulement avec `refinement:{from:"unknown-scope",quote}`, où `quote` cite mot pour
mot la phrase observée renvoyée dans `portal.orderRequirements[].message` (par
exemple « minimum de 50 produits par commande ») ; une catégorie doit y être
nommée. Le code `observed-requirement-scope-unconfirmed` signale une citation
absente ou insuffisante. Une portée déjà connue ne se modifie jamais.

Un minimum rattaché à la catégorie racine de la boutique, celle qui contient tout
le catalogue, porte sur la commande entière. Ne le recopie pas en double sous une
portée `cart` : ADE fusionne lui-même un minimum de catégorie identique à un
minimum de commande.

Les URL de photos proviennent des attributs observés et respectent le contrat natif ;
ne fabrique pas une miniature. Préserve les commandes exploitables si les PDF sont
absents. À l’inverse, si le portail publie des factures mais aucun historique de
commandes (pas de rubrique de commandes dans l’espace client, ou une liste vide
alors que des factures existent sur la même période), déclare
`orderSource:"invoice"` : ADE reconstitue alors les achats depuis les factures.
Garde `"portal"` dès qu’un historique de commandes est observé, même sans lignes.
Le checkout reste distinct d’un minimum actuellement non atteint : conserve
le parcours officiel vérifié sans ajouter d’envoi de commande ni de paiement. Si le
panier est vide, laisse `checkout` absent : la sonde `panierReel:true` le qualifiera,
puis reporte sa route observée avant livraison.

## Disposition des factures

Le moteur lit les PDF de factures avec `invoiceLayout`, déclaré par le connecteur.
Copie chaque libellé mot pour mot depuis le texte de la facture, sans expression
régulière : le moteur ignore la casse, les accents et les espaces. `issuer`
accepte un libellé ou une liste de variantes qui doit reconnaître chaque
version de rapport observée. Seuls les mots du nom de `issuer` sont reconnus
dans n’importe quel ordre, et un mot de sept lettres ou plus d’un nom de
plusieurs mots peut porter une seule faute de frappe ; ajoute une variante pour
une autre forme juridique, un autre nom ou toute autre coquille. Les autres
libellés doivent garder l’ordre imprimé. Renseigne
`issuer`, `headings.invoice` et `headings.creditNote`, `numberLabel`, `dateLabel`,
`orderReferenceLabel` si la commande est citée, et `totals.ht`, `totals.ttc`,
`totals.merchandise`.

Dans `lines`, `header` reprend les cellules d’en-tête du tableau, ou une liste
de ces en-têtes quand le rapport est imprimé dans plusieurs langues, et `columns`
attribue à chaque colonne un rôle : `reference`, `name`, `quantity`,
`billingUnit`, `unitPrice`, `total`, `vatRate`, `gtin`, `printedPackQuantity` ou
`ignore`. `rowShape` vaut `single-line` quand une ligne porte tous ses montants,
ou `label-then-amounts` quand la désignation précède une ligne de montants ;
`billingUnitLabel` signale alors une sous-ligne d’unité facturée. `end` liste les
libellés qui terminent le tableau. `taxBasis` vaut `HT`, `TTC`, ou
`proved-by-subtotal` lorsque seule l’égalité avec le sous-total de marchandises
établit la base.

Joins dans `recipe.invoiceTexts` un à trois textes de facture fictifs, inventés
mais structurés comme l’original, que cette disposition lit entièrement. Pour
Odoo, la disposition standard s’applique sans déclaration ; `invoiceLayout` la
remplace entièrement si le rapport imprimé diffère. Pars alors de la disposition
standard fournie par ADE et garde ses en-têtes français et anglais ; la `recipe`
d’un manifeste Odoo contient seulement `invoiceTexts`. Après la correction d’une lecture erronée,
incrémente `revision` : ADE relit alors les factures concernées. Une réparation
`invoice-analysis` ne modifie que `invoiceLayout` et `recipe.invoiceTexts`, et
doit lire entièrement au moins une facture enregistrée encore illisible sans
cesser de lire celles déjà lues.

## Livrable et reprise

Livre comme entrée de recette un manifeste JSON complet, sans secrets ni documents
client copiés. Pour un jeton de formulaire, le programme peut utiliser la valeur
dans une requête autorisée ; il ne la renvoie pas dans ses résultats.

Corrige le rôle indiqué par le diagnostic puis reprends la recette sur la nouvelle
empreinte. Ne retire pas une capacité observée pour obtenir un succès. Charge
`consulter_contrat_connecteur({etape:"recette-fictive"})` avant les tests.
Un refus `manifest-invalid` liste dans `issues`, et dans `brouillon.manifestIssues`,
le chemin `path` et la règle `message` de chaque champ refusé. Corrige toi-même
ces champs puis reteste ; ce refus de schéma ne relève pas de
`app-correction-required`.
Le diagnostic `request.sourcePosition` indique la ligne et la colonne du programme
fourni, sans exposer de valeur du compte. Relis cette ligne puis observe la route
en échec pour corriger le lecteur ; ne renvoie pas le même candidat sans changement.
