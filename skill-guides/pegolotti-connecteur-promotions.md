---
name: pegolotti-connecteur-promotions
description: >-
  Examiner les sources et la couverture des promotions d’un fournisseur Pegolotti,
  corriger leur lecteur et vérifier le reçu natif du relevé. Utiliser lorsqu’une
  création ou réparation laisse des promotions manquantes ou une portée partielle.
---

# Examiner et vérifier les promotions

Charge cette mission avec `consulter_contrat_connecteur({mission:"promotions"})`.
Conserve la même demande, le fournisseur et le compte connecté. Une promotion
repérée et une sélection promotionnelle complètement parcourue sont deux preuves
différentes ; ne transforme pas un statut partiel en succès par une déclaration.

## Trouver les sources et leur portée

Examine les liens et filtres de promotions du portail, leur pagination et leurs
compteurs ; lis aussi les badges, prix barrés, remises et données de variantes dans
les listes et fiches produit. Leurs API ou scripts de lecture peuvent expliquer un
marqueur que le HTML ne rend pas directement. Suis uniquement des routes observées.

Détermine si la source est le catalogue complet du compte ou seulement une
sélection de promotions. Relève les périmètres qui changent le résultat : compte,
magasin, livraison/retrait, variante et période lorsqu’ils sont affichés. Un prix
sur place moins élevé qu’un prix livré n’est pas à lui seul une promotion.

Pour une source catalogue, identifie le marqueur positif et la manière dont le
site indique explicitement les références sans promotion. Un booléen absent à
cause d’une réponse incomplète reste inconnu. Pour une sélection dédiée, l’absence
d’une référence ne prouve son état hors promotion que si le contrat et la couverture
native de cette sélection permettent réellement cette conclusion.

## Construire et vérifier

Le lecteur doit parcourir toutes les pages et variantes de la source annoncée,
avec des identifiants stables et des états `active`/`inactive` établis. Conserve la
preuve : ancien montant, remise ou marqueur du fournisseur selon le contrat. Ne
fabrique pas un ancien prix lorsqu’un simple badge est publié.

Teste les cas fictifs applicables : plusieurs pages, dernière page, sélection
vide reconnue, référence active et inactive, doublon cohérent, états contradictoires
et réponse sans marqueur attendu. Une page de connexion ou un format inconnu doit
être refusé, pas interprété comme une liste vide de promotions.
Si une projection bornée masque la suite d’une page longue, applique le contrôle
de la réponse complète et la fixture de pagination du skill de construction.

Lis ensuite le reçu natif du relevé courant. Une sélection courante vérifiée
(`listed`) exige une fin de parcours, des états exploitables sans contradiction ni
limite et le bon compte/périmètre. Ce reçu ne prouve pas l’historique promotionnel
antérieur. Une couverture de catalogue complète ne suffit pas si les marqueurs de
promotion n’ont pas été lus ou contrôlés.

## Reprendre les manques

Si le reçu est absent ou partiel, identifie sa cause : pages restantes, marqueurs
inconnus, variantes manquantes, contradictions, limite de lecture, échec de session
ou relevé qui appartient à un ancien lecteur. Observe la source manquante, corrige
le programme ou son raccordement au relevé natif, puis repasse les recettes. Ne
réduis pas les capacités ni le nombre de produits pour obtenir un statut vérifié.

Après activation et import, vérifie le reçu réellement persisté. Actualise le plan
seulement sur ce résultat. S’il manque une capacité moteur plutôt qu’un sélecteur,
conserve son diagnostic exact pour correction du système ; changer une étiquette
ou annoncer une impossibilité du fournisseur ne résout pas ce défaut.
