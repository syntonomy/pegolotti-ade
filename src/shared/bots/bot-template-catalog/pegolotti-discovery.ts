import type { BotTemplate } from '../bot-templates'

export const PEGOLOTTI_DISCOVERY_TEMPLATE = 'pegolotti-recherche-fournisseurs'

export const pegolottiDiscoveryTemplate: BotTemplate = {
  id: PEGOLOTTI_DISCOVERY_TEMPLATE,
  category: 'pegolotti',
  name: 'Agent Recherche',
  line: 'Trouve de nouveaux fournisseurs et des alternatives pour les articles du magasin.',
  firstChat: 'Demande quels articles de Mon magasin rechercher.',
  mascot: 'H2',
  watches: 'Les articles sélectionnés dans Nouvelles offres.',
  does: 'Recherche les pages publiques de fournisseurs, vérifie le produit et enregistre les offres sourcées dans la boîte de l’article.',
  reports: 'Présente les offres lisibles et indique les caractéristiques qui restent à confirmer.',
  connectors: [],
  skills: ['pegolotti-rechercher-fournisseurs'],
  events: [],
  schedules: [],
  example: [
    'J’ai trouvé deux conditionnements chez de nouveaux fournisseurs. Les fiches sont dans Nouvelles offres.',
    'Cette alternative est vendue par carton de 24. Le port reste à confirmer.'
  ]
}
