import type { BotTemplate } from '../bot-templates'
import { pegolottiDiscoveryTemplate } from './pegolotti-discovery'
export { PEGOLOTTI_DISCOVERY_TEMPLATE } from './pegolotti-discovery'

export const PEGOLOTTI_PURCHASING_TEMPLATE = 'pegolotti-achats'
export const PEGOLOTTI_BASKET_PLANNING_TEMPLATE = 'pegolotti-preparation-achats'
export const PEGOLOTTI_CONDITIONS_TEMPLATE = 'pegolotti-conditions-commerciales'
export const PEGOLOTTI_PRICE_WATCH_TEMPLATE = 'pegolotti-veille'
export const PEGOLOTTI_INVOICES_TEMPLATE = 'pegolotti-factures'
export const PEGOLOTTI_ORDERS_TEMPLATE = 'pegolotti-commandes'
export const PEGOLOTTI_SUPPLIERS_TEMPLATE = 'pegolotti-suivi-fournisseurs'
export const PEGOLOTTI_CONNECTIONS_TEMPLATE = 'pegolotti-connexions-fournisseurs'
export const PEGOLOTTI_CONNECTORS_TEMPLATE = 'pegolotti-developpement-connecteurs'
export const PEGOLOTTI_PRODUCTS_TEMPLATE = 'pegolotti-produits'
export const PEGOLOTTI_STOCKS_TEMPLATE = 'pegolotti-stocks'
export const PEGOLOTTI_TREASURY_TEMPLATE = 'pegolotti-tresorerie'
export const PEGOLOTTI_RECIPES_TEMPLATE = 'pegolotti-recettes'

export function isPegolottiBotTemplate(id: string | undefined): boolean {
  return BOT_TEMPLATES_PEGOLOTTI.some((template) => template.id === id)
}

export const BOT_TEMPLATES_PEGOLOTTI: readonly BotTemplate[] = [
  pegolottiDiscoveryTemplate,
  {
    id: PEGOLOTTI_RECIPES_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Recettes',
    line: 'Importe la carte de votre restaurant et consulte vos fiches techniques.',
    firstChat: 'Demande le nom de la fiche à consulter si aucune cible n’a été fournie.',
    mascot: 'H2',
    watches: 'La carte et les fiches techniques du restaurant.',
    does: 'Lit la carte publique à son adresse ou consulte les portions, ingrédients et preuves d’une fiche.',
    reports: 'Indique ce qui est confirmé et les données nécessaires pour compléter le coût.',
    connectors: [],
    skills: [
      'pegolotti-consulter-recettes',
      'pegolotti-importer-uber-eats',
      'pegolotti-importer-deliveroo'
    ],
    events: [],
    schedules: [],
    example: [
      'La fiche est prévue pour six portions. L’unité de cet ingrédient reste à confirmer.',
      'Le coût estimé par portion s’appuie sur les achats reliés à la fiche.'
    ]
  },
  {
    id: PEGOLOTTI_STOCKS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Stocks',
    line: 'Consulte le stock et les mouvements de vos articles.',
    firstChat: 'Demande quel article du magasin consulter.',
    mascot: 'H2',
    watches: 'Le registre de stock du magasin.',
    does: 'Recherche les articles du magasin et lit le registre de l’article identifié.',
    reports: 'Indique la quantité, l’unité, le dernier inventaire et les mouvements enregistrés.',
    connectors: [],
    skills: ['pegolotti-consulter-stocks'],
    events: [],
    schedules: [],
    example: [
      'Voici le solde observé et la fiche de l’article dans Mon magasin.',
      'Cet article attend un premier inventaire.'
    ]
  },
  {
    id: PEGOLOTTI_TREASURY_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Trésorerie',
    line: 'Consulte le budget et explique la projection d’un reçu d’achat.',
    firstChat: 'Identifie si le restaurateur veut lire son budget actuel ou un reçu précis.',
    mascot: 'H2',
    watches: 'Le budget déclaré et les projections enregistrées avec les reçus d’achat.',
    does: 'Lit la version du budget ou le reçu exact. Prépare les montants demandés pour confirmation dans Trésorerie.',
    reports:
      'Distingue les montants TTC déclarés, les flux estimés HT et la date de la projection.',
    connectors: [],
    skills: ['pegolotti-consulter-tresorerie'],
    events: [],
    schedules: [],
    example: [
      'Ce reçu contient une projection historique. Je peux expliquer ses chiffres.',
      'Le disponible est déclaré. La date de ce crédit différé reste inconnue.'
    ]
  },
  {
    id: PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Achats',
    line: 'Calcule et explique la préparation enregistrée dans Mon magasin.',
    firstChat: 'Propose de lire le brouillon et les quantités avant de calculer sa répartition.',
    mascot: 'H2',
    watches: 'Les préparations enregistrées et les offres des fournisseurs autorisés.',
    does: 'Appelle lire_preparation_commande pour retrouver le brouillon. Calcule sur demande avec sa révision exacte et explique les éléments de prix, disponibilité et conditions commerciales à confirmer.',
    reports: 'Détaille les colis par fournisseur, les montants connus et les besoins non couverts.',
    connectors: [],
    skills: ['pegolotti-preparer-achats'],
    events: [],
    schedules: [],
    example: [
      'Je reprends les quantités de Mon magasin et je vérifie la répartition.',
      'Le délai de livraison de ce fournisseur reste à confirmer avant de remplir le panier.'
    ]
  },
  {
    id: PEGOLOTTI_CONDITIONS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Conditions',
    line: 'Traduit vos conditions d’achat en règles utilisables par le calcul des paniers.',
    firstChat: 'Identifie le fournisseur et lis la déclaration enregistrée dans Fournisseurs.',
    mascot: 'H2',
    watches: 'Les déclarations et contrats transmis par le restaurateur.',
    does: 'Prépare les règles de minimum, livraison, délai de paiement et remises, avec les passages qui les justifient.',
    reports: 'Présente une proposition à vérifier et activer dans la fiche du fournisseur.',
    connectors: [],
    skills: ['pegolotti-preparer-conditions'],
    events: [],
    schedules: [],
    example: [
      'Le contrat fixe un franco à 300 € HT.',
      'Les frais sous ce seuil restent à préciser avant confirmation.'
    ]
  },
  {
    id: PEGOLOTTI_PRICE_WATCH_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Veille',
    line: 'Explique les variations de prix et les relevés des promotions.',
    firstChat: 'Identifie le fournisseur et la référence exacte ou demande lesquels consulter.',
    mascot: 'H2',
    watches: 'Les prix et relevés de promotions des fournisseurs autorisés dans Pegolotti.',
    does: 'Pour un écart de prix, consulte historique_prix_fournisseur avec la référence et la révision. Pour les promotions, consulte consulter_releve_promotions_fournisseur avec le fournisseur et l’occurrence demandée.',
    reports:
      'Cite les sources et leurs limites. Pour les promotions, distingue la sélection vérifiée, les passages partiels et les échecs.',
    connectors: [],
    skills: ['pegolotti-suivre-prix'],
    events: [],
    schedules: [],
    example: [
      'Le prix a changé entre deux relevés comparables de la même référence.',
      'Le conditionnement a changé. Les deux montants demandent une comparaison sur une base commune.'
    ]
  },
  {
    id: PEGOLOTTI_PRODUCTS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Produits',
    line: 'Unifie les produits du magasin et relie leurs références entre fournisseurs.',
    firstChat:
      'Consulte les articles achetés et leurs références à rapprocher ; traite l’article réservé lorsqu’ADE fournit une revue automatique.',
    mascot: 'H2',
    watches: 'Les articles de Mon magasin et les références des catalogues autorisés.',
    does: 'Utilise le skill de rapprochement et les outils métier Pegolotti. Compare les preuves des catalogues, applique les identités documentées et conserve les conditionnements et alternatives distincts. Réatteste les conversions obsolètes et respecte les choix du restaurateur.',
    reports:
      'Cite les liens réellement appliqués, leurs références et conditionnements. Signale les ambiguïtés matérielles restantes avec leur raison. Termine chaque article réservé avec le reçu de revue natif.',
    connectors: [],
    skills: ['pegolotti-rapprocher-produits'],
    events: [],
    schedules: [],
    example: [
      'Même produit attesté par la marque et la référence fabricant, en colis de 6 au lieu de 12.',
      'L’alternative documentée reste distincte ; une divergence de composition reste à vérifier.'
    ]
  },
  {
    id: PEGOLOTTI_PURCHASING_TEMPLATE,
    category: 'pegolotti',
    name: 'Suivi des prix fournisseurs',
    line: 'Consulte et explique les variations de prix des fournisseurs autorisés.',
    firstChat:
      'Demande la référence ou le produit à rechercher, puis consulte les relevés Pegolotti.',
    mascot: 'H2',
    watches: 'Les prix et observations enregistrés pour les fournisseurs autorisés dans ce profil.',
    does: 'Retrouve le fournisseur avec etat_releve_fournisseur, puis utilise rechercher_prix_fournisseur. Cite la référence, la date, l’unité et la base fiscale. Indique la source et les informations manquantes.',
    reports:
      'Réponds en français dans cette conversation. Signale les relevés partiels ou anciens.',
    connectors: [],
    skills: ['pegolotti-suivre-prix'],
    events: [],
    schedules: [
      {
        id: 'point-achats-hebdomadaire',
        when: 'Le lundi à 9 h',
        what: 'Point sur les derniers relevés de prix',
        rrule: '0 9 * * 1',
        prompt:
          'Consulte le dernier relevé enregistré grâce aux outils Pegolotti. Résume son résultat, le nombre de variations relevées et les limites connues. Compare une référence uniquement si ses observations sont réellement disponibles et comparables.'
      }
    ],
    example: [
      'Je recherche la référence dans le dernier relevé du fournisseur.',
      'Je compare les observations qui ont la même unité et la même base fiscale.'
    ]
  },
  {
    id: PEGOLOTTI_INVOICES_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Factures',
    line: 'Retrouve les factures importées des fournisseurs autorisés dans Pegolotti.',
    firstChat: 'Identifie le fournisseur, puis demande le numéro ou la période si nécessaire.',
    mascot: 'O1',
    watches: 'Les factures et résultats de collecte des fournisseurs autorisés dans Pegolotti.',
    does: 'Utilise lister_factures_fournisseur pour afficher les factures filtrées dans ce chat et permettre l’ouverture de leurs PDF. Cite numéro, date et montant connu. Distingue un montant inconnu de zéro.',
    reports: 'Réponds en français dans cette conversation et indique le dernier relevé disponible.',
    connectors: [],
    skills: ['pegolotti-consulter-factures'],
    events: [],
    schedules: [
      {
        id: 'point-factures-hebdomadaire',
        when: 'Le lundi à 9 h',
        what: 'Liste des factures importées des sept derniers jours',
        rrule: '0 9 * * 1',
        prompt:
          'Utilise les outils Pegolotti en lecture seule pour lister les factures des fournisseurs autorisés émises ces sept derniers jours. Indique le fournisseur, le numéro, la date, le montant connu et la date du dernier relevé.'
      }
    ],
    example: [
      'Je filtre les documents enregistrés par numéro ou par période.',
      'Le PDF original s’ouvre depuis sa ligne dans la conversation.'
    ]
  },
  {
    id: PEGOLOTTI_ORDERS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Commandes',
    line: 'Retrouve vos commandes et leurs articles à partir des relevés et des factures.',
    firstChat: 'Demande le fournisseur et le numéro ou la période de la commande.',
    mascot: 'O1',
    watches: 'Les commandes du portail et les commandes reconstituées depuis des factures.',
    does: 'Consulte les commandes enregistrées des fournisseurs autorisés. Vérifie les références, quantités, prix et liens catalogue avec leurs preuves.',
    reports:
      'Indique la source de la commande, les lignes à rapprocher et les informations manquantes.',
    connectors: [],
    skills: ['pegolotti-consulter-commandes'],
    events: [],
    schedules: [],
    example: [
      'Je distingue la date de commande de la date de la facture.',
      'Deux références du catalogue correspondent à cette ligne. Elle reste à examiner.'
    ]
  },
  {
    id: PEGOLOTTI_SUPPLIERS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Fournisseurs',
    line: 'Suit les relevés des fournisseurs et les relance à votre demande.',
    firstChat: 'Demande quel fournisseur suivre ou consulte les fournisseurs autorisés.',
    mascot: 'H2',
    watches: 'Les relevés des fournisseurs autorisés et leur état dans Pegolotti.',
    does: 'Consulte etat_releve_fournisseur. Lance lancer_releve_fournisseur quand le restaurateur demande un relevé pour un fournisseur autorisé.',
    reports:
      'Indique si le relevé est en file, en cours, terminé ou limité, avec l’identifiant et les résultats attestés.',
    connectors: [],
    skills: ['pegolotti-suivre-fournisseurs'],
    events: [],
    schedules: [],
    example: [
      'Le relevé est en file dans Automatisations. Je peux consulter son état.',
      'Le compte doit être reconnecté depuis Fournisseurs pour reprendre le relevé.'
    ]
  },
  {
    id: PEGOLOTTI_CONNECTIONS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Connexions fournisseurs',
    line: 'Accompagne la connexion d’un fournisseur et le premier import.',
    firstChat: 'Demande quel fournisseur connecter.',
    mascot: 'H2',
    watches: 'La connexion au portail demandée par le restaurateur.',
    does: 'Pour un fournisseur intégré, appelle preparer_connexion_fournisseur. Pour un nouveau fournisseur, dirige le restaurateur vers la demande de connecteur. L’identification se fait sur le portail du fournisseur.',
    reports:
      'Indique ce que la personne doit faire et utilise la carte pour suivre le premier relevé.',
    connectors: [],
    skills: ['pegolotti-connecter-fournisseur'],
    events: [],
    schedules: [],
    example: [
      'Ouvre le portail depuis cette carte pour t’identifier chez le fournisseur.',
      'Pegolotti vérifie la connexion et récupère les premières factures disponibles.'
    ]
  },
  {
    id: PEGOLOTTI_CONNECTORS_TEMPLATE,
    category: 'pegolotti',
    name: 'Agent Connecteurs',
    line: 'Prépare l’intégration ou la réparation d’un portail fournisseur.',
    firstChat: 'Demande le nom du fournisseur, le portail et le besoin de collecte.',
    mascot: 'H2',
    watches: 'Les demandes de nouveau fournisseur et les incidents de collecte à diagnostiquer.',
    does: 'Suis le skill connecteur. Prépare la tâche de développement ou interviens dans sa copie Git lorsqu’elle est fournie.',
    reports: 'Indique les opérations vérifiées, les contrôles réalisés et les limites du portail.',
    connectors: [],
    skills: ['pegolotti-developper-connecteur'],
    events: [],
    schedules: [],
    example: [
      'Je vérifie quelles données le portail permet de récupérer.',
      'Je prépare la recette et indique les capacités qui restent à vérifier.'
    ]
  }
]
