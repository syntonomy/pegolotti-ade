import type { PegolottiNavigationRequest } from '@/app-shell/pegolotti-navigation-intent'
import {
  PEGOLOTTI_CONNECTIONS_TEMPLATE,
  PEGOLOTTI_CONNECTORS_TEMPLATE,
  PEGOLOTTI_INVOICES_TEMPLATE,
  PEGOLOTTI_ORDERS_TEMPLATE,
  PEGOLOTTI_PRICE_WATCH_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE
} from '../../../../../shared/bots/bot-template-catalog/pegolotti'
import type { Bot } from '../../../../../shared/bot-types'
import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId
} from '../../../../../shared/pegolotti'

export type PegolottiWorldRoleStation = {
  slot: number
  screen: string
  navigation: PegolottiNavigationRequest
  role?: PegolottiWorldRole
  roleLabel?: string
  office?: 'document' | 'catalog' | 'calculation' | 'cart' | 'browser' | 'storage'
}

type ManagedRole = NonNullable<Bot['pegolottiManagedRole']>
export type PegolottiWorldRole =
  | ManagedRole
  | 'products'
  | 'connections'
  | 'connectors'
  | 'developer'

export type PegolottiWorldScope = {
  role?: PegolottiWorldRole
  supplierId?: PegolottiLiveSupplierId
}

function station(
  role: PegolottiWorldRole,
  slot: number,
  roleLabel: string,
  office: PegolottiWorldRoleStation['office'],
  screen: string,
  navigation: PegolottiNavigationRequest
): [PegolottiWorldRole, PegolottiWorldRoleStation] {
  return [role, { role, slot, roleLabel, office, screen, navigation }]
}

const stationDefinitions: ReadonlyMap<PegolottiWorldRole, PegolottiWorldRoleStation> = new Map([
  station('suppliers', 0, 'Relevés et catalogues fournisseurs', 'browser', 'Fournisseurs', {
    destination: 'suppliers'
  }),
  station('invoices', 1, 'Lecture et contrôle des factures', 'document', 'Factures', {
    destination: 'invoices'
  }),
  station('main-assistant', 2, 'Coordination de l’équipe', 'document', 'Assistant Pegolotti', {
    destination: 'assistant'
  }),
  station('orders', 3, 'Collecte et rapprochement des commandes', 'document', 'Commandes', {
    destination: 'orders'
  }),
  station('purchasing', 4, 'Préparation des achats', 'cart', 'Préparation de commande', {
    destination: 'preparation'
  }),
  station('products', 5, 'Rapprochement des références', 'catalog', 'Mon magasin', {
    destination: 'store'
  }),
  station('price-watch', 6, 'Veille des prix et promotions', 'catalog', 'Suivi des prix', {
    destination: 'prices'
  }),
  station('stocks', 7, 'Suivi des stocks', 'storage', 'Stocks', { destination: 'stocks' }),
  station('treasury', 8, 'Prévisions de trésorerie', 'calculation', 'Trésorerie', {
    destination: 'treasury'
  }),
  station('connectors', 9, 'Création et réparation des connecteurs', 'browser', 'Fournisseurs', {
    destination: 'suppliers'
  }),
  station('connections', 10, 'Connexions aux portails', 'browser', 'Fournisseurs', {
    destination: 'suppliers'
  }),
  station('developer', 11, 'Diagnostic et correction des incidents', 'calculation', 'Journal', {
    destination: 'logs'
  }),
  station(
    'conditions',
    12,
    'Définition des conditions commerciales',
    'calculation',
    'Fournisseurs',
    {
      destination: 'suppliers'
    }
  ),
  station('recipes', 13, 'Analyse des fiches techniques', 'document', 'Recettes', {
    destination: 'recipes'
  }),
  station('supplier-watch', 14, 'Suivi fournisseur', 'catalog', 'Fournisseurs', {
    destination: 'suppliers'
  })
])

export const worldRoleStations: readonly PegolottiWorldRoleStation[] = Array.from(
  stationDefinitions.values()
)

const templateRoles: ReadonlyMap<string, PegolottiWorldRole> = new Map([
  [PEGOLOTTI_PRODUCTS_TEMPLATE, 'products'],
  [PEGOLOTTI_CONNECTORS_TEMPLATE, 'connectors'],
  [PEGOLOTTI_CONNECTIONS_TEMPLATE, 'connections'],
  [PEGOLOTTI_INVOICES_TEMPLATE, 'invoices'],
  [PEGOLOTTI_ORDERS_TEMPLATE, 'orders'],
  [PEGOLOTTI_PRICE_WATCH_TEMPLATE, 'price-watch']
])

export const worldStationForRole = (
  role: PegolottiWorldRole
): PegolottiWorldRoleStation | undefined => stationDefinitions.get(role)

export function worldRoleStation({
  pegolottiManagedRole,
  templateId
}: Pick<Bot, 'pegolottiManagedRole' | 'templateId'>): PegolottiWorldRoleStation | undefined {
  const role = pegolottiManagedRole ?? (templateId && templateRoles.get(templateId))
  return role ? worldStationForRole(role) : undefined
}

export function worldHomeSupplier(bot: Bot): PegolottiLiveSupplierId | undefined {
  const scoped = Object.entries(bot.pegolottiConnectorReadAccess ?? {}).flatMap(([id, allowed]) =>
    allowed === true && isPegolottiLiveSupplierId(id) ? [id] : []
  )
  return scoped.length === 1 ? scoped[0] : undefined
}
