import type { Bot } from './bot-types'
import type { PegolottiCommercialExtensionId } from './pegolotti-commercial-extensions'

export type PegolottiBusinessAssistantRole = NonNullable<Bot['pegolottiManagedRole']> | 'products'

type Page = {
  route: string
  title: string
  order: number
  worldRole?: PegolottiBusinessAssistantRole
}

type BusinessModule = {
  id: string
  pages: readonly Page[]
  assistants?: readonly PegolottiBusinessAssistantRole[]
  extensionId?: PegolottiCommercialExtensionId
}

const modules = [
  {
    id: 'suppliers',
    pages: [
      { route: 'suppliers', title: 'Fournisseurs', order: 10 },
      { route: 'catalogue', title: 'Catalogue', order: 20 },
      { route: 'graph', title: 'Graph', order: 25 }
    ],
    assistants: ['suppliers', 'conditions', 'supplier-watch']
  },
  {
    id: 'purchasing',
    pages: [
      { route: 'store', title: 'Mon magasin', order: 30, worldRole: 'products' },
      { route: 'orders', title: 'Commandes', order: 90, worldRole: 'orders' }
    ],
    assistants: ['products', 'orders']
  },
  {
    id: 'preparation',
    extensionId: 'preparation',
    pages: [{ route: 'preparation', title: 'Préparation', order: 35, worldRole: 'purchasing' }],
    assistants: ['purchasing']
  },
  {
    id: 'supplier-discovery',
    extensionId: 'supplier-discovery',
    pages: [{ route: 'supplier-discovery', title: 'Nouvelles offres', order: 36 }],
    assistants: ['discovery']
  },
  {
    id: 'invoices',
    pages: [{ route: 'invoices', title: 'Factures', order: 100, worldRole: 'invoices' }],
    assistants: ['invoices']
  },
  {
    id: 'statistics',
    extensionId: 'statistics',
    pages: [{ route: 'statistics', title: 'Statistiques', order: 105 }]
  },
  {
    id: 'price-watch',
    pages: [{ route: 'prices', title: 'Suivi des prix', order: 80, worldRole: 'price-watch' }],
    assistants: ['price-watch']
  },
  {
    id: 'stocks',
    extensionId: 'stocks',
    pages: [{ route: 'stocks', title: 'Stocks', order: 60, worldRole: 'stocks' }],
    assistants: ['stocks']
  },
  {
    id: 'treasury',
    extensionId: 'treasury',
    pages: [{ route: 'treasury', title: 'Trésorerie', order: 70, worldRole: 'treasury' }],
    assistants: ['treasury']
  },
  {
    id: 'recipes',
    extensionId: 'recipes',
    pages: [{ route: 'recipes', title: 'Carte et recettes', order: 40, worldRole: 'recipes' }],
    assistants: ['recipes']
  },
  {
    id: 'pos',
    extensionId: 'pos',
    pages: [{ route: 'pos', title: 'Caisse de simulation', order: 50 }]
  },
  {
    id: 'operations',
    pages: [
      { route: 'overview', title: 'Vue d’ensemble', order: 5 },
      { route: 'logs', title: 'Journal', order: 110 },
      { route: 'connections', title: 'Connexions', order: 120 },
      { route: 'formation', title: 'Formation', order: 130 }
    ]
  }
] as const satisfies readonly BusinessModule[]

export type PegolottiBusinessModuleId = (typeof modules)[number]['id']
export type PegolottiBusinessRoute = (typeof modules)[number]['pages'][number]['route']
export type PegolottiBusinessPage = Page & {
  route: PegolottiBusinessRoute
  module: PegolottiBusinessModuleId
  extensionId?: PegolottiCommercialExtensionId
}

export const PEGOLOTTI_BUSINESS_PAGES: readonly PegolottiBusinessPage[] = modules
  .flatMap(({ id, pages, ...module }) =>
    pages.map((page) => ({
      ...page,
      module: id,
      extensionId: 'extensionId' in module ? module.extensionId : undefined
    }))
  )
  .sort((a, b) => a.order - b.order)

export function getPegolottiBusinessPage(route: PegolottiBusinessRoute): PegolottiBusinessPage
export function getPegolottiBusinessPage(route: unknown): PegolottiBusinessPage | undefined
export function getPegolottiBusinessPage(route: unknown): PegolottiBusinessPage | undefined {
  return PEGOLOTTI_BUSINESS_PAGES.find((page) => page.route === route)
}

export function getPegolottiAssistantModule(role: PegolottiBusinessAssistantRole) {
  return modules.find(
    (module) =>
      'assistants' in module &&
      (module.assistants as readonly PegolottiBusinessAssistantRole[]).includes(role)
  )
}
