import type { Translate } from '@/i18n/use-translate'
import type { PegolottiBusinessRoute } from '../../../shared/pegolotti-business-modules'

export function pegolottiBusinessPageTitles(t: Translate): Record<PegolottiBusinessRoute, string> {
  return {
    overview: t('pegolotti.businessPages.overview', 'Overview'),
    suppliers: t('pegolotti.businessPages.suppliers', 'Suppliers'),
    catalogue: t('pegolotti.businessPages.catalogue', 'Catalogue'),
    graph: t('pegolotti.businessPages.graph', 'Graph'),
    store: t('pegolotti.businessPages.store', 'My products'),
    orders: t('pegolotti.businessPages.orders', 'Orders'),
    preparation: t('pegolotti.businessPages.preparation', 'Preparation'),
    'supplier-discovery': t('pegolotti.businessPages.supplierDiscovery', 'New offers'),
    invoices: t('pegolotti.businessPages.invoices', 'Invoices'),
    statistics: t('pegolotti.businessPages.statistics', 'Statistics'),
    prices: t('pegolotti.businessPages.prices', 'Price tracking'),
    stocks: t('pegolotti.businessPages.stocks', 'Stocks'),
    treasury: t('pegolotti.businessPages.treasury', 'Cash flow'),
    recipes: t('pegolotti.businessPages.recipes', 'Menu and recipes'),
    pos: t('pegolotti.businessPages.pos', 'Sandbox POS'),
    logs: t('pegolotti.businessPages.logs', 'Logs'),
    connections: t('pegolotti.businessPages.connections', 'Connections'),
    formation: t('pegolotti.businessPages.formation', 'Training')
  }
}
