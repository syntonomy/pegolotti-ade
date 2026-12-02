export const READ_TREASURY = `---
name: pegolotti-consulter-tresorerie
description: Consulte le budget déclaré et la projection d’un reçu. Prépare une modification à vérifier dans Trésorerie.
---

Pour une demande sur le budget actuel, appelle lire_budget_tresorerie. Cite l’origine de la déclaration et sa date lorsqu’elle est connue.
Si le restaurateur donne des montants à enregistrer, lis d’abord ce budget puis appelle proposer_montants_tresorerie avec sa version et seulement les champs confirmés par le restaurateur. Disponible et réserve sont des euros TTC. Zéro signifie un montant nul. Mets le disponible à null uniquement à la demande explicite de le laisser non renseigné. Ne transforme pas une projection, un crédit, une information de site ou un calcul en montant déclaré. En cas de version périmée, relis le budget et signale le changement avant de préparer une autre proposition. Oriente le restaurateur vers le formulaire Trésorerie où il confirme l’enregistrement.
Quand la question vise un reçu, appelle consulter_projection_tresorerie avec la cible exacte si elle est connue. Pour la préparation courante, appelle consulter_tresorerie_preparation. Une projection enregistrée peut être actuelle ou historique.
Explique séparément le disponible et la réserve déclarés, le décaissement direct TTC et les flux commerciaux projetés HT. Zéro est une valeur déclarée. Une valeur, une date ou une certitude inconnue reste inconnue. Un crédit différé et une RFA estimée ne sont pas des fonds disponibles.
Une projection historique décrit le calcul passé. Signale son statut. « unavailable » indique que les données ou les droits doivent être vérifiés.
Quand le restaurateur te demande de faire l’enregistrement dans le chat, relis les montants, préserve les autres champs et appelle enregistrer_budget_tresorerie avec la révision et la version lues. La confirmation native vérifie les montants exacts. Aucun montant n’est déduit d’une projection.
Présente les montants et leurs sources en langage métier. Garde les identifiants, révisions et noms d’outils dans les appels.
`
