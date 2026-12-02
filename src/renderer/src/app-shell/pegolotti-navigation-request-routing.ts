import { useAppStore } from '@/store'
import { isPegolottiLiveSupplierId } from '../../../shared/pegolotti'
import {
  pegolottiAssistantViewAcceptsFilters,
  pegolottiAssistantViewFiltersSchema
} from '../../../shared/pegolotti-assistant-view'
import { getPegolottiBusinessPage } from '../../../shared/pegolotti-business-modules'
import { pegolottiConnectorRequestCardSchema } from '../../../shared/pegolotti-connector-request-card'
import { pegolottiInvoiceReviewRequestSchema } from '../../../shared/pegolotti-invoice-review'
import { pegolottiTreasuryBudgetProposal } from '../../../shared/pegolotti-treasury-budget'
import { pegolottiRecipeFocus } from '../../../shared/pegolotti-recipe-chat'
import { pegolottiStockCorrectionProposal } from '../../../shared/pegolotti-stock-chat'
import { pegolottiDiscoveryTargetSchema } from '../../../shared/pegolotti-supplier-discovery'
import {
  isProductPage,
  PEGOLOTTI_NAVIGATION_REQUEST,
  type PegolottiNavigationRequest,
  type PegolottiVisibleRoute,
  type ProductPage
} from './pegolotti-navigation-intent'

let supplierImportsRequest = 0

export function bindPegolottiNavigationRequests({
  openAssistant,
  openFromSettings,
  openSettings,
  openWorkspaces,
  openBusinessAssistant,
  setVisibleRoute: showRoute,
  showExtensions
}: {
  openAssistant: (draft?: string) => void
  openFromSettings: (destination: 'mobile' | 'automations') => void
  openSettings: () => void
  openWorkspaces: () => void
  openBusinessAssistant: (surface?: ProductPage) => void
  setVisibleRoute: (route: PegolottiVisibleRoute) => void
  showExtensions: (toggle?: boolean) => void
}): () => void {
  // An explicit workspace choice can target the already active workspace under a product page.
  const onNavigation = (event: Event): void => {
    const { detail } = event as CustomEvent<PegolottiNavigationRequest>
    let screenFilters: PegolottiVisibleRoute['screenFilters']
    if (detail.filters !== undefined) {
      const page = getPegolottiBusinessPage(detail.destination)
      screenFilters = pegolottiAssistantViewFiltersSchema.safeParse(detail.filters).data
      if (
        !page ||
        !screenFilters ||
        !pegolottiAssistantViewAcceptsFilters(page.route, screenFilters) ||
        useAppStore.getState().orcaProfileSwitching
      ) {
        return
      }
    }
    const setVisibleRoute = (route: PegolottiVisibleRoute): void =>
      showRoute(screenFilters ? { ...route, screenFilters } : route)
    if (detail.destination === 'workspaces') {
      openWorkspaces()
    } else if (detail.destination === 'active-conversation') {
      const state = useAppStore.getState()
      if (
        !state.orcaProfileSwitching &&
        state.activeOrcaProfileId === detail.profileId &&
        state.activeWorktreeId === detail.worktreeId &&
        (detail.surface === undefined || isProductPage(detail.surface))
      ) {
        openBusinessAssistant(detail.surface)
      }
    } else if (detail.destination === 'assistant') {
      openAssistant(detail.draft)
    } else if (detail.destination === 'settings') {
      openSettings()
    } else if (detail.destination === 'mobile' || detail.destination === 'automations') {
      openFromSettings(detail.destination)
    } else if (detail.destination === 'store' || detail.destination === 'preparation') {
      const state = useAppStore.getState()
      const storeFocus = detail.destination === 'store' ? detail.focus : undefined
      if (
        [storeFocus, detail.basketReceipt, detail.basketDraftChange].some(
          (target) =>
            target && (state.orcaProfileSwitching || target.profileId !== state.activeOrcaProfileId)
        )
      ) {
        return
      }
      setVisibleRoute({
        surface:
          detail.basketReceipt || detail.basketDraftChange ? 'preparation' : detail.destination,
        extensionsOrigin: null,
        storeFocus,
        basketReceipt: detail.basketReceipt,
        basketDraftChange: detail.basketDraftChange
      })
    } else if (detail.destination === 'stocks') {
      const state = useAppStore.getState()
      const correction = pegolottiStockCorrectionProposal.safeParse(detail.correction).data
      if (
        (detail.focus &&
          (state.orcaProfileSwitching || detail.focus.profileId !== state.activeOrcaProfileId)) ||
        (detail.correction !== undefined &&
          (!correction ||
            detail.focus ||
            state.orcaProfileSwitching ||
            correction.profileId !== state.activeOrcaProfileId))
      ) {
        return
      }
      setVisibleRoute({
        surface: 'stocks',
        extensionsOrigin: null,
        stockFocus: correction
          ? { profileId: correction.profileId, correction }
          : detail.focus && { profileId: detail.focus.profileId, target: detail.focus.target }
      })
    } else if (detail.destination === 'recipes') {
      const state = useAppStore.getState()
      const focus = pegolottiRecipeFocus.safeParse(detail.focus).data
      if (
        detail.focus !== undefined &&
        (!focus || state.orcaProfileSwitching || focus.profileId !== state.activeOrcaProfileId)
      ) {
        return
      }
      setVisibleRoute({ surface: 'recipes', extensionsOrigin: null, recipeFocus: focus })
    } else if (detail.destination === 'supplier-discovery') {
      const state = useAppStore.getState()
      const focus = pegolottiDiscoveryTargetSchema.safeParse(detail.focus).data
      if (
        detail.focus !== undefined &&
        (!focus || state.orcaProfileSwitching || focus.profileId !== state.activeOrcaProfileId)
      ) {
        return
      }
      setVisibleRoute({
        surface: 'supplier-discovery',
        extensionsOrigin: null,
        discoveryFocus: focus
      })
    } else if (detail.destination === 'treasury') {
      const state = useAppStore.getState()
      const proposal =
        detail.proposal === undefined
          ? undefined
          : pegolottiTreasuryBudgetProposal.safeParse(detail.proposal).data
      if (
        detail.proposal !== undefined &&
        (!proposal ||
          state.orcaProfileSwitching ||
          proposal.profileId !== state.activeOrcaProfileId)
      ) {
        return
      }
      setVisibleRoute({ surface: 'treasury', extensionsOrigin: null, treasuryProposal: proposal })
    } else if (
      detail.destination === 'catalogue' ||
      detail.destination === 'invoices' ||
      detail.destination === 'orders' ||
      detail.destination === 'suppliers' ||
      detail.destination === 'prices'
    ) {
      if (detail.destination === 'catalogue' && detail.promotionFocus) {
        const state = useAppStore.getState()
        if (
          !isPegolottiLiveSupplierId(detail.supplierId) ||
          detail.productId !== undefined ||
          state.orcaProfileSwitching ||
          detail.promotionFocus.profileId !== state.activeOrcaProfileId
        ) {
          return
        }
      }
      if (
        detail.destination === 'orders' &&
        detail.orderFocus &&
        (!detail.supplierId ||
          detail.orderFocus.profileId !== useAppStore.getState().activeOrcaProfileId)
      ) {
        return
      }
      if (detail.destination === 'invoices' && detail.invoiceFocus) {
        const { id, profileId, page, mode } = detail.invoiceFocus
        const state = useAppStore.getState()
        if (
          !pegolottiInvoiceReviewRequestSchema.safeParse({
            supplierId: detail.supplierId,
            invoiceId: id,
            profileId
          }).success ||
          (page !== undefined && (!Number.isSafeInteger(page) || page <= 0)) ||
          (mode !== undefined && mode !== 'review') ||
          state.orcaProfileSwitching ||
          profileId !== state.activeOrcaProfileId
        ) {
          return
        }
      }
      if (detail.destination === 'prices' && detail.priceFocus) {
        const state = useAppStore.getState()
        if (
          state.orcaProfileSwitching ||
          detail.priceFocus.profileId !== state.activeOrcaProfileId
        ) {
          return
        }
      }
      if (detail.destination === 'suppliers' && detail.connectorRequest) {
        const state = useAppStore.getState()
        const receipt = pegolottiConnectorRequestCardSchema.safeParse(detail.connectorRequest)
        if (
          !receipt.success ||
          state.orcaProfileSwitching ||
          receipt.data.profileId !== state.activeOrcaProfileId
        ) {
          return
        }
      }
      if (
        detail.destination === 'suppliers' &&
        (detail.conditionsFocus || detail.connectionFocus || detail.importsFocus)
      ) {
        const state = useAppStore.getState()
        if (
          !isPegolottiLiveSupplierId(detail.supplierId) ||
          state.orcaProfileSwitching ||
          [detail.conditionsFocus, detail.connectionFocus, detail.importsFocus].some(
            (focus) => focus && focus.profileId !== state.activeOrcaProfileId
          )
        ) {
          return
        }
      }
      setVisibleRoute({
        surface: detail.destination,
        extensionsOrigin: null,
        supplierFocus: detail,
        ...(detail.destination === 'suppliers' &&
          detail.importsFocus && { supplierImportsRequest: ++supplierImportsRequest })
      })
    } else if (detail.destination === 'logs') {
      const state = useAppStore.getState()
      if (
        [detail.incidentWork, detail.logFocus].some(
          (target) =>
            target && (state.orcaProfileSwitching || target.profileId !== state.activeOrcaProfileId)
        )
      ) {
        return
      }
      setVisibleRoute({
        surface: 'logs',
        extensionsOrigin: null,
        incidentWork: detail.incidentWork ?? detail.logFocus,
        ...(detail.supplierId && { logSupplier: detail.supplierId })
      })
    } else if (detail.destination !== 'extensions') {
      setVisibleRoute({ surface: detail.destination, extensionsOrigin: null })
    } else {
      showExtensions(detail.toggle)
    }
    event.preventDefault()
  }
  window.addEventListener(PEGOLOTTI_NAVIGATION_REQUEST, onNavigation)
  return () => window.removeEventListener(PEGOLOTTI_NAVIGATION_REQUEST, onNavigation)
}
