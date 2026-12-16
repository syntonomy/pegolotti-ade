import type { PegolottiLiveSupplierId, PegolottiPriceFocus } from '../../../shared/pegolotti'
import type { PegolottiAssistantViewFilters } from '../../../shared/pegolotti-assistant-view'
import type { PegolottiBasketStockTarget } from '../../../shared/pegolotti-basket'
import type { PegolottiBasketReceiptTarget } from '../../../shared/pegolotti-basket-receipt'
import type { PegolottiBasketDraftRequest } from '../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiConnectorRequestCard } from '../../../shared/pegolotti-connector-request-card'
import type { PegolottiOrchestratedWorkTarget } from '../../../shared/pegolotti-orchestrated-work'
import type { PegolottiTreasuryBudgetProposal } from '../../../shared/pegolotti-treasury-budget'
import type { PegolottiRecipeFocus } from '../../../shared/pegolotti-recipe-chat'
import type { PegolottiStockCorrectionProposal } from '../../../shared/pegolotti-stock-chat'
import type { PegolottiDiscoveryTarget } from '../../../shared/pegolotti-supplier-discovery'
import {
  getPegolottiBusinessPage,
  type PegolottiBusinessRoute
} from '../../../shared/pegolotti-business-modules'

export const PEGOLOTTI_NAVIGATION_REQUEST = 'pegolotti:navigation-request'

const shellPages = ['agents', 'extensions'] as const

export type ProductPage = PegolottiBusinessRoute | (typeof shellPages)[number]
export type PegolottiAssistantDock = { profileId: string; worktreeId: string; visible: boolean }
export type PegolottiStoreFocus = { profileId: string; productId: string; proposalUid?: string }
export type PegolottiStoreProposalFocus = PegolottiStoreFocus & { proposalUid: string }
type PegolottiStockCapacityFocus = { profileId: string; target: PegolottiBasketStockTarget }
export type PegolottiStockFocus =
  | (PegolottiStockCapacityFocus & { correction?: never })
  | { profileId: string; target?: never; correction: PegolottiStockCorrectionProposal }
export type PegolottiInvoiceFocus = {
  id: string
  profileId: string
  page?: number
  mode?: 'review'
}
export type PegolottiLogFocus = { id: string; profileId: string }
export type PegolottiIncidentFocus = PegolottiOrchestratedWorkTarget | PegolottiLogFocus

type Surface = ProductPage | 'assistant' | 'native' | 'workspaces' | 'automations' | 'settings'

export type PegolottiVisibleRoute = {
  surface: Surface
  extensionsOrigin: Surface | null
  settingsOrigin?: Surface
  screenFilters?: PegolottiAssistantViewFilters
  assistantDock?: PegolottiAssistantDock
  worldOpen?: boolean
  mobileFocusRequest?: number
  storeFocus?: PegolottiStoreFocus
  basketReceipt?: PegolottiBasketReceiptTarget
  basketDraftChange?: PegolottiBasketDraftRequest
  stockFocus?: PegolottiStockFocus
  treasuryProposal?: PegolottiTreasuryBudgetProposal
  recipeFocus?: PegolottiRecipeFocus
  discoveryFocus?: PegolottiDiscoveryTarget
  incidentWork?: PegolottiIncidentFocus
  logSupplier?: PegolottiLiveSupplierId
  supplierImportsRequest?: number
  supplierFocus?: Extract<
    PegolottiNavigationRequest,
    { destination: 'suppliers' | 'catalogue' | 'orders' | 'invoices' | 'prices' }
  >
}

export function isProductPage(route: string): route is ProductPage {
  return Boolean(getPegolottiBusinessPage(route)) || shellPages.some((page) => page === route)
}

export type PegolottiNavigationRequest = { filters?: PegolottiAssistantViewFilters } & (
  | { destination: 'workspaces' }
  | { destination: 'agents' }
  | {
      destination: 'active-conversation'
      profileId: string | null
      worktreeId: string
      surface?: ProductPage
    }
  | { destination: 'assistant'; draft?: string }
  | { destination: 'settings' }
  | { destination: 'mobile' }
  | { destination: 'automations' }
  | {
      destination: 'store'
      focus?: PegolottiStoreFocus
      basketReceipt?: PegolottiBasketReceiptTarget
      basketDraftChange?: PegolottiBasketDraftRequest
    }
  | {
      destination: 'preparation'
      basketReceipt?: PegolottiBasketReceiptTarget
      basketDraftChange?: PegolottiBasketDraftRequest
    }
  | {
      destination: 'stocks'
      focus?: PegolottiStockCapacityFocus
      correction?: PegolottiStockCorrectionProposal
    }
  | { destination: 'recipes'; focus?: PegolottiRecipeFocus }
  | { destination: 'supplier-discovery'; focus?: PegolottiDiscoveryTarget }
  | { destination: 'pos' | 'connections' | 'formation' | 'statistics' | 'overview' | 'graph' }
  | { destination: 'treasury'; proposal?: PegolottiTreasuryBudgetProposal }
  | {
      destination: 'prices'
      supplierId?: PegolottiLiveSupplierId
      priceFocus?: PegolottiPriceFocus
    }
  | {
      destination: 'suppliers'
      supplierId?: PegolottiLiveSupplierId
      connectorRequest?: PegolottiConnectorRequestCard
      /** A supplier conversation's profile shows one part of the record at a time. */
      profileTab?: 'overview' | 'conditions' | 'settings'
      conditionsFocus?: { profileId: string }
      connectionFocus?: { profileId: string }
      importsFocus?: { profileId: string }
    }
  | {
      destination: 'catalogue'
      supplierId?: PegolottiLiveSupplierId
      productId?: string
      promotionFocus?: { profileId: string }
    }
  | {
      destination: 'orders'
      supplierId?: PegolottiLiveSupplierId
      orderFocus?: { id: string; profileId: string }
    }
  | {
      destination: 'invoices'
      supplierId?: PegolottiLiveSupplierId
      invoiceFocus?: PegolottiInvoiceFocus
    }
  | {
      destination: 'logs'
      supplierId?: PegolottiLiveSupplierId
      incidentWork?: PegolottiOrchestratedWorkTarget
      logFocus?: PegolottiLogFocus
    }
  | { destination: 'extensions'; toggle?: boolean }
)

export function requestPegolottiNavigation(request: PegolottiNavigationRequest): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.api?.pegolotti) &&
    !window.dispatchEvent(
      new CustomEvent<PegolottiNavigationRequest>(PEGOLOTTI_NAVIGATION_REQUEST, {
        detail: request,
        cancelable: true
      })
    )
  )
}

export function requestPegolottiSettingsDestination(pane: string, origin?: 'palette'): boolean {
  if (pane === 'automations' && origin === 'palette') {
    return requestPegolottiNavigation({ destination: 'automations' })
  }
  if (pane === 'mobile') {
    return requestPegolottiNavigation({ destination: 'mobile' })
  }
  return pane === 'plugins' && requestPegolottiNavigation({ destination: 'extensions' })
}
