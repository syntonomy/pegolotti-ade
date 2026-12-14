---
name: pegolotti-connecteur-commerce
description: >-
  Examiner et extraire les informations commerciales propres à un fournisseur
  Pegolotti : tarifs par mode, unité facturée, format, conditionnement, variantes
  et mesures. Utiliser pendant la découverte, la construction ou une réparation.
---

# Examiner les données nécessaires aux achats

Charge cette mission avec `consulter_contrat_connecteur({mission:"commerce"})`.
Conserve le fournisseur, le compte et le candidat de la demande existante. Le
schéma retourné pour l’étape `construire` fait autorité pour les sorties disponibles.

## Observer les formats du fournisseur

Depuis les listes, suis les fiches et variantes réellement observées. Examine
leurs libellés, tableaux, données intégrées, API de lecture et contrôles du thème.
Une liste peut masquer le prix sur place, les caractéristiques et le contenu du
colis ; le lecteur doit alors enrichir chaque référence depuis sa fiche ou l’API.
Cartographie les différents formats rencontrés par catégorie, variante et type de
produit, puis écris le lecteur qui les parcourt ; ne collecte pas manuellement
toutes les fiches avant de construire les scripts.

Pour chaque format, relève ce qui est publié :

- Identifiant exact, référence, GTIN, variante, marque et catégorie.
- Prix courant et base HT/TTC, monnaie, TVA explicitement donnée, prix barré ou
  remise, paliers ou prix conditionnels. Distingue prix livré, retrait, sur place,
  magasin sélectionné, adresse et compte professionnel lorsque le site le fait.
- Unité vendue et facturée : colis, sachet, pièce, kilogramme, litre ou poids
  variable ; précise à quelle unité correspond chaque montant.
- Format annoncé, conditionnement, nombre de contenants, contenu par contenant,
  poids ou volume net, poids égoutté et quantité par colis.
- Caractéristiques utiles au choix de la référence lorsqu’elles sont publiées :
  composition, allergènes, labels, origine, conservation et durée de conservation.
  Conserve leur texte dans la description ou les attributs, sans les déduire du nom.
- Stock, possibilité de commander hors stock, minimum et pas. Charge la mission
  `quantites` pour leurs règles ; le contenu du colis ne suffit pas à les déduire.
- Conditions de commande, livraison, franco, frais ou consigne lorsqu’ils sont
  publiés. Distingue un frais, une quantité de produit et un minimum de commande.
  Lis les pages publiques de livraison, CGV et FAQ du portail. Reporte ce qu’elles
  publient dans `deliveryTerms`, avec leur `sourceUrl` : `deliveryWeekdays`
  (`monday`…`sunday`), `orderCutoff` (`time` "HH:MM" et `daysBeforeDelivery`),
  `deliveryFee`, `freeDeliveryFrom` et `zoneMinimums` en centimes avec leur base
  HT/TTC, et `modificationDeadline`. Une base non publiée s’écrit `unknown` ;
  elle reste affichée sans devenir une règle. Des conditions par zone vont dans
  `zones` (`zone`, `sourceUrl`, jours, heure limite, `leadTime`, `deliveryFee`
  avec `per` éventuel, `freeDeliveryFrom`, `minimumOrder`) ; des pages qui se
  contredisent vont dans `conflicts` (`field`, `zone`, au moins deux `values`
  `{text, sourceUrl}`) au lieu de choisir. Si les pages lues ne publient rien
  d’utilisable, déclare `review:{state:"not-published"|"unreadable", reason,
  sources}`. Chaque source doit être une page ouverte pendant la construction ;
  la lecture structurelle renvoie `deliveryText` pour les pages qui en publient.
  Une capacité `deliveryTerms` observée et absente du manifeste est refusée
  (`observed-capability-omitted`). Le minimum qui bloque le panier reste dans
  `orderRequirements`.
- Rattrapage automatique : ADE relit les pages informatives d’un connecteur actif
  sans `deliveryTerms`. S’il y trouve des conditions, il ouvre une
  tâche `Portée conditions-livraison` qui n’est pas une demande du restaurateur.
  Ouvre les pages citées, puis livre le manifeste actif inchangé hormis
  `deliveryTerms`, avec des sources lues pendant cette tâche. Le test panier réel est refusé : le panier
  déjà validé reste inchangé. Si ces pages ne permettent pas
  d’établir les conditions, termine sans livrer et explique pourquoi ; cette
  conclusion vaut jusqu’à la prochaine livraison du connecteur.

Les mêmes noms de champ ne décrivent pas forcément la même chose selon les sites.
Relie les sources par référence et variante exactes ; ne fusionne pas deux tarifs,
magasins ou conditionnements parce que les noms de produits se ressemblent.

## Conserver sans déformer

Réutilise les champs du contrat : `packaging`, `unit`, `attributes`, `measurements`
et `identity`. `format` conserve le format annoncé séparément du conditionnement.
Les attributs gardent les caractéristiques supplémentaires effectivement lues,
avec des intitulés compréhensibles. Conserve les textes utiles sans les remplacer
par une interprétation silencieuse.

`prices` conserve les montants simultanément publiés pour `delivery` et `pickup`,
leur base fiscale, leur unité/base de prix et leur provenance. `amountCents` reste
le montant courant applicable établi par la session, avec `fulfillment` lorsqu’il
est connu. Ne choisis jamais le tarif le plus bas comme prix par défaut. Un tarif
public ne remplace pas un prix professionnel connecté. Ne calcule pas un prix HT
à partir d’un TTC sans taux de TVA établi.

Un prix au kilo ne devient pas un prix au colis. Un poids estimé ou variable ne
devient pas un total ferme. Garde inconnue la base nécessaire à une comparaison
qui ne peut pas être établie ; cela ne justifie pas de supprimer les autres
informations exploitables du catalogue.

Dans le contrat, `priceBasis:"pack"` désigne l’unité de vente commandable : elle
peut être un colis, un sac, une bouteille ou une pièce. Conserve son libellé dans
`unit`. `priceBasis:"unit"` désigne le tarif d’une unité contenue lorsque celle-ci
diffère de l’unité commandée ; `kg` et `l` sont des tarifs rapportés. Une pièce
vendue à l’unité peut donc avoir `priceBasis:"pack"` et `unit:"pièce"`, sans être
présentée comme un carton. La conversion repose sur le conditionnement établi.

Distingue l’unité commandable et facturée du PCB logistique. « Conditionnement :
12 bouteilles par carton » ne prouve pas que le prix affiché est celui du carton.
Établis l’unité de prix depuis un libellé tarifaire ou le parcours de quantité et
de panier de la référence exacte ; ni le seul conditionnement ni une opération
arithmétique sans cette portée ne suffisent. Si elle reste indéterminée, conserve
`unit:null`, les prix bruts publiés et les textes sourcés dans `attributes`, sans
leur attribuer une unité supposée.

## Contrôler la cohérence sans exclure la référence

Le format peut décrire une unité contenue ou le colis complet. Distingue PCB,
SPCB, nombre de contenants, quantité par contenant et quantité totale avant de
comparer des nombres. « Format 1 L, six briques de 1 L par pack » est cohérent :
un litre décrit la brique, six litres le pack. « 48 pièces de 100 g » permet un
calcul de 4,8 kg pour ce colis lorsque cette portée est établie.

Si le format dit « 12 kg » et le conditionnement « cinq sachets de 2 kg par colis »,
conserve les deux textes. Le calcul du contenu déclaré donne dix kilogrammes ;
c’est une détection d’écart, pas l’autorisation de corriger le fournisseur en
remplaçant douze par dix. Pour les mesures de même nature et de même portée
explicitement publiées, conserve les attributs sourcés : le normaliseur natif
produit les mesures et leurs conflits. N’envoie pas une propriété de programme
ignorée par le schéma, et ne transforme pas un format ambigu en poids net établi.
Une absence après examen reste inconnue, pas zéro ni une valeur inventée.

Vérifie aussi l’unité d’un prix rapporté avant de parler de poids contradictoire.
Un colis de 4,8 kg à 40 euros correspond à environ 8,33 euros par kilogramme :
8,33 n’est pas un poids. Compare seulement un même mode de vente, une même base
HT/TTC, des unités compatibles et une même période, en tenant compte de l’arrondi.
La différence livraison/retrait ou ancien prix/prix promotionnel n’est pas une
incohérence de prix.

Les avertissements natifs conservent leurs sources et leur calcul. La référence
reste visible et commandable ; son prix de vente publié est conservé. Une quantité
de colis incertaine empêche seulement une conversion ou une comparaison automatique
non prouvée, pas l’ajout au panier. Le client voit l’avertissement. Une facture ou
une réponse du fournisseur peut ensuite fournir une preuve complémentaire pour
la référence exacte ; ne remplace pas automatiquement les données du site à partir
d’une supposition ou d’un document d’un autre conditionnement.

## Tester et corriger

Prépare des fixtures fictives reproduisant chaque structure utile : deux tarifs
différents par mode, prix au kilo et au colis, variante, format et conditionnement
distincts, PCB sans unité de prix prouvée, données absentes et données
contradictoires. Les valeurs attendues doivent inclure les champs commerciaux
effectivement observés ; réussir avec le
seul nom et un prix ne vérifie pas leur extraction.

Après la recette réelle et le premier import, relis des références représentatives
avec `observer_portail_fournisseur({suivi:true,rechercheLocale:"nom ou référence observé"})`
et confronte `catalogueLocal.products` à leurs sources exactes, en vérifiant
l’identifiant et la variante. Cette lecture vise le profil ADE de la tâche, sans
nouvelle connexion. Un import en cours ou partiel ne prouve pas les champs du
nouveau lecteur ; vérifie les états complets selon le skill `activer`. Contrôle
les deux tarifs, unités, format, conditionnement et mesures dans le stockage, pas
seulement dans la réponse du programme. Une propriété ignorée par le contrat ou
perdue à l’import est un défaut à corriger, pas une absence du fournisseur.
Après activation, signale ce défaut avec `signalerLectureLocale` sur la même
recherche native, selon la mission `activer`, pour transmettre la preuve à la
réparation. Avant réparation, `local-before-repair` est le diagnostic de l’ancienne
livraison. Des textes bruts contradictoires conservés ou une unité réellement
indéterminée ne justifient pas de relancer la correction.

Si une famille de fiches ne fournit pas les champs pourtant affichés, observe son
format et corrige son parsing, puis repasse les recettes sur le même candidat.
Préserve les autres capacités et les données existantes. Actualise la checklist
avec les formats couverts et les inconnues qui restent réellement sans source.
