import type { Bot } from '../../shared/bot-types'
import type { PegolottiAiSharingApi } from '../../shared/pegolotti-ai-sharing'
import type { PegolottiInvoiceInboxApi } from '../../shared/pegolotti-invoice-inbox'
import type { PegolottiAssistantApi } from './pegolotti-assistant-api'
import type {
  PegolottiSignedReleaseSource,
  PegolottiVerifiedSignedInstall
} from '../../shared/pegolotti-signed-install-chat'
import type {
  PegolottiWhatsAppPersonalStatus,
  PegolottiWhatsAppStatus
} from '../../shared/pegolotti-whatsapp'
import type { PegolottiSupplierCredentialsApi } from '../../shared/pegolotti-supplier-credentials'
import type { PegolottiInvoiceRelationsApi } from './pegolotti-invoice-relations-api'
import type { PegolottiBasketInput, PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type { PegolottiBasketPreferencesApi } from '../../shared/pegolotti-basket-preferences'
import type {
  PegolottiBasketCartActivityUpdate,
  PegolottiBasketCartApplication,
  PegolottiBasketCartConfirmation,
  PegolottiBasketCartReview,
  PegolottiBasketCartReviewRequest,
  PegolottiBasketDraftState
} from '../../shared/pegolotti-basket-carts'
import type {
  PegolottiBasketDraftSave,
  PegolottiBasketDraftScope
} from '../../shared/pegolotti-basket-draft-edit'
import type {
  PegolottiBasketReceiptTarget,
  PegolottiBasketReceiptView
} from '../../shared/pegolotti-basket-receipt'
import type {
  PegolottiPurchasingAccessApproval,
  PegolottiPurchasingAccessResult
} from '../../shared/pegolotti-purchasing-access'
import type { PegolottiTreasuryProjectionView } from '../../shared/pegolotti-treasury-projection'
import type { PegolottiOrchestratedWorkUpdate } from '../../shared/pegolotti-orchestrated-work'
import type { PegolottiCatalogueApi } from './pegolotti-catalogue-api'
import type { PegolottiRecipeArchiveApi } from '../../shared/pegolotti-recipe-archive'
import type { PegolottiRestaurantMenuApi } from '../../shared/pegolotti-restaurant-menu'
import type { PegolottiSupplierDiscoveryApi } from '../../shared/pegolotti-supplier-discovery'
import type { PegolottiPosSandboxApi } from '../../shared/pegolotti-pos-sandbox'
import type { PegolottiCommercialModulesApi } from '../../shared/pegolotti-commercial-modules'
import type { PegolottiNativeDelegationApi } from '../../shared/pegolotti-invoice-delegation-link'
import type {
  PegolottiCommercialExtensionId,
  PegolottiCommercialExtension
} from '../../shared/pegolotti-commercial-extensions'
import type {
  PegolottiInvoiceCadence,
  PegolottiInvoiceCadenceSettings,
  PegolottiInvoiceAnalysisProgress,
  PegolottiLiveSupplierId,
  PegolottiManualInvoiceImportResult,
  PegolottiHistoricalPriceMovement,
  PegolottiPortalPriceFocus,
  PegolottiDocumentPriceFocus,
  PegolottiPricePeriod,
  PegolottiPriceSeriesPoint,
  PegolottiPriceSeriesQuery,
  PegolottiPriceSource,
  PegolottiSnapshot,
  PegolottiSupplierAutomation,
  PegolottiSupplierDirectoryEntry,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiSupplierRecordsApi } from '../../shared/pegolotti-supplier-records'
import type { PegolottiCodexReadiness } from '../../shared/pegolotti-codex-readiness'
import type { PegolottiBrowserConnectionsApi } from './pegolotti-browser-connections-api'
import type {
  PegolottiMaintenanceInspection,
  PegolottiSignedReleaseImport,
  PegolottiSignedReleaseInstall
} from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiMetroInvoiceBackfill } from '../../shared/pegolotti-metro-invoice-backfill'
import type { PegolottiInvoiceAnalysisUpdate } from '../../shared/pegolotti-invoice-analysis-activity'
import type {
  PegolottiInvoiceReview,
  PegolottiInvoiceReviewRequest,
  PegolottiInvoiceReviewSource
} from '../../shared/pegolotti-invoice-review'
import type { PegolottiInvoiceImportScope } from '../../shared/pegolotti-invoice-queue-card'
import type { PegolottiInvoiceChatApi } from '../../shared/pegolotti-invoice-chat-import'
import type {
  PegolottiInvoiceCorrectionReceipt,
  PegolottiInvoiceCorrectionRequest
} from '../../shared/pegolotti-invoice-correction'
import type {
  PegolottiInvoiceVersionDocumentRequest,
  PegolottiInvoiceVersionListRequest,
  PegolottiInvoiceVersionPage
} from '../../shared/pegolotti-invoice-versions'
import type { PegolottiProductReviewActivityUpdate } from '../../shared/pegolotti-product-review-activity'
import type {
  PegolottiSupplierCollectionActivityUpdate,
  PegolottiSupplierWorkDetailUpdate
} from '../../shared/pegolotti-supplier-collection-activity'
import type { PegolottiRestaurantStoreApi } from '../../shared/pegolotti-restaurant-store'
import type { PegolottiPurchaseStatisticsApi } from '../../shared/pegolotti-purchase-statistics'
import type { PegolottiConnectorLifecycleApi } from '../../shared/pegolotti-connector-lifecycle'
import type { PegolottiConnectorRequestsApi } from '../../shared/pegolotti-connector-requests'
import type {
  PegolottiMission,
  PegolottiMissionHistoryPage,
  PegolottiMissionHistoryQuery,
  PegolottiMissionInput
} from '../../shared/pegolotti-missions'
import type {
  PegolottiPortalPreviewFrame,
  PegolottiPortalPreviewRequest
} from '../../shared/pegolotti-portal-preview'
import type {
  PegolottiLogFilters,
  PegolottiLogPage,
  PegolottiLogTask,
  PegolottiMaintenanceConversation,
  PegolottiMaintenanceSettings
} from '../../shared/pegolotti-logs'
import type {
  InvoiceProductProcessingOpenRequest,
  InvoiceProductProcessingReceipt,
  InvoiceProductProcessingRequest
} from '../../shared/pegolotti-invoice-product-processing'
import type { PegolottiProductOrderCaseApi } from '../../shared/pegolotti-product-order-case-list'
import type { PegolottiCommercialConditionsApi } from './pegolotti-commercial-conditions-api'
import type { PegolottiDemoBasketApi } from '../../shared/pegolotti-demo-basket'
import type {
  PegolottiCartChange,
  PegolottiCatalogueCartQuantity,
  PegolottiCatalogueState,
  PegolottiPreparedCartChange,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'

export type PegolottiApi = PegolottiAssistantApi &
  PegolottiBrowserConnectionsApi &
  PegolottiAiSharingApi &
  PegolottiInvoiceInboxApi &
  PegolottiSupplierRecordsApi &
  PegolottiConnectorLifecycleApi &
  PegolottiConnectorRequestsApi &
  PegolottiInvoiceChatApi &
  PegolottiInvoiceRelationsApi &
  PegolottiCatalogueApi &
  PegolottiProductOrderCaseApi &
  PegolottiPurchaseStatisticsApi &
  PegolottiCommercialConditionsApi &
  PegolottiDemoBasketApi &
  PegolottiNativeDelegationApi &
  PegolottiBasketPreferencesApi &
  PegolottiApplicationApi

type PegolottiApplicationApi = {
  orchestratedWork: () => Promise<PegolottiOrchestratedWorkUpdate>
  restaurantStore: PegolottiRestaurantStoreApi
  restaurantMenu: PegolottiRestaurantMenuApi
  commercialModules: PegolottiCommercialModulesApi
  commercialExtensions(): Promise<PegolottiCommercialExtension[]>
  installCommercialExtension(id: PegolottiCommercialExtensionId): Promise<string>
  basketDraft(): Promise<PegolottiBasketDraftState>
  saveBasketDraft(
    input: PegolottiBasketDraftSave
  ): Promise<{ draft: PegolottiBasketInput; revision: string }>
  onBasketDraftChange(listener: (profileId: string) => void): () => void
  basketReceipt(target: PegolottiBasketReceiptTarget): Promise<PegolottiBasketReceiptView>
  approvePurchasingAccess(
    input: PegolottiPurchasingAccessApproval
  ): Promise<PegolottiPurchasingAccessResult>
  treasuryProjection(target: PegolottiBasketReceiptTarget): Promise<PegolottiTreasuryProjectionView>
  prepareTreasuryAssistant(
    target: PegolottiBasketReceiptTarget | { profileId: string }
  ): Promise<Bot>
  calculateBasket(
    input: PegolottiBasketInput,
    scope?: PegolottiBasketDraftScope
  ): Promise<PegolottiBasketResult>
  previewBasketCarts(scope: PegolottiBasketCartReviewRequest): Promise<PegolottiBasketCartReview>
  applyBasketCarts(scope: PegolottiBasketCartConfirmation): Promise<PegolottiBasketCartApplication>
  basketCartActivity(): Promise<PegolottiBasketCartActivityUpdate>
  onBasketCartActivity(callback: (update: PegolottiBasketCartActivityUpdate) => void): () => void
  logs(filters: PegolottiLogFilters): Promise<PegolottiLogPage>
  onLogsChange(listener: () => void): () => void
  maintenanceSettings(): Promise<PegolottiMaintenanceSettings>
  maintenanceConversations(): Promise<PegolottiMaintenanceConversation[]>
  setupMaintenance(input: {
    sessionId: string
    workspaceId: string
    automatic: boolean
  }): Promise<PegolottiMaintenanceSettings>
  openMaintenanceTask(logId: string): Promise<PegolottiLogTask>
  startMaintenanceWorker(logId: string): Promise<PegolottiLogTask>
  inspectMaintenanceCandidate(logId: string): Promise<PegolottiMaintenanceInspection>
  importSignedRelease(
    logId: string,
    expected?: PegolottiSignedReleaseSource
  ): Promise<PegolottiSignedReleaseImport>
  installSignedRelease(
    logId: string,
    expected?: PegolottiVerifiedSignedInstall
  ): Promise<PegolottiSignedReleaseInstall>
  reportReleaseStartup(profileId: string): Promise<void>
  snapshot(): Promise<PegolottiSnapshot>
  metroInvoiceBackfill(): Promise<PegolottiMetroInvoiceBackfill | null>
  supplierInvoiceAnalysisProgress(
    supplierId: PegolottiLiveSupplierId
  ): Promise<PegolottiInvoiceAnalysisProgress>
  resumeSupplierInvoiceAnalysis?(scope: {
    profileId: string
    supplierId: PegolottiLiveSupplierId
  }): Promise<boolean>
  invoiceAnalysisActivity(): Promise<PegolottiInvoiceAnalysisUpdate>
  onInvoiceAnalysisActivity(callback: (update: PegolottiInvoiceAnalysisUpdate) => void): () => void
  productReviewActivity(): Promise<PegolottiProductReviewActivityUpdate>
  supplierCollectionActivity(): Promise<PegolottiSupplierCollectionActivityUpdate>
  supplierWorkDetail(
    supplierId: PegolottiLiveSupplierId
  ): Promise<PegolottiSupplierWorkDetailUpdate>
  onProductReviewActivity(
    callback: (update: PegolottiProductReviewActivityUpdate) => void
  ): () => void
  portalPreview?(
    request: PegolottiPortalPreviewRequest
  ): Promise<PegolottiPortalPreviewFrame | null>
  supplierDirectory(): Promise<PegolottiSupplierDirectoryEntry[]>
  priceMovements(
    days: PegolottiPricePeriod,
    source?: PegolottiPriceSource
  ): Promise<PegolottiHistoricalPriceMovement[]>
  priceSeries(query: PegolottiPriceSeriesQuery): Promise<PegolottiPriceSeriesPoint[]>
  portalPriceMovement(
    input: PegolottiPortalPriceFocus
  ): Promise<PegolottiHistoricalPriceMovement | null>
  documentPriceMovement(
    input: PegolottiDocumentPriceFocus
  ): Promise<PegolottiHistoricalPriceMovement | null>
  importCatalogue(supplierId: PegolottiLiveSupplierId): Promise<PegolottiCatalogueState>
  readSupplierCart(supplierId: PegolottiLiveSupplierId): Promise<PegolottiSupplierCart>
  setCatalogueCartQuantity(
    supplierId: PegolottiLiveSupplierId,
    target: PegolottiCatalogueCartQuantity
  ): Promise<PegolottiSupplierCart>
  prepareSupplierCartChange(
    supplierId: PegolottiLiveSupplierId,
    change: PegolottiCartChange,
    scopeFingerprint?: string
  ): Promise<PegolottiPreparedCartChange>
  confirmCartChange(intentId: string): Promise<PegolottiSupplierCart>
  whatsApp: {
    status(): Promise<PegolottiWhatsAppStatus>
    connect(key: string): Promise<PegolottiWhatsAppStatus>
    disconnect(): Promise<PegolottiWhatsAppStatus>
    personalStatus(): Promise<PegolottiWhatsAppPersonalStatus>
    pairPersonal(): Promise<PegolottiWhatsAppPersonalStatus>
    disconnectPersonal(): Promise<PegolottiWhatsAppPersonalStatus>
  }
  supplierCredentials: PegolottiSupplierCredentialsApi
  codexReadiness(): Promise<PegolottiCodexReadiness>
  supplierAutomation(supplierId: PegolottiSupplierId): Promise<PegolottiSupplierAutomation>
  invoiceCadence(supplierId: PegolottiLiveSupplierId): Promise<PegolottiInvoiceCadence | null>
  setInvoiceCadence(
    supplierId: PegolottiLiveSupplierId,
    settings: PegolottiInvoiceCadenceSettings
  ): Promise<PegolottiInvoiceCadence>
  onSupplierChange(callback: (supplierId: PegolottiSupplierId) => void): () => void
  connect(supplierId: PegolottiSupplierId): Promise<PegolottiSnapshot>
  checkConnection(supplierId: PegolottiSupplierId): Promise<PegolottiSnapshot>
  sync(supplierId: PegolottiSupplierId): Promise<PegolottiSnapshot>
  setMonitoring(supplierId: PegolottiSupplierId, enabled: boolean): Promise<PegolottiSnapshot>
  openInvoice(invoiceId: string): Promise<void>
  readInvoicePdf(invoiceId: string, scope?: PegolottiInvoiceReviewSource): Promise<string>
  invoiceVersions(input: PegolottiInvoiceVersionListRequest): Promise<PegolottiInvoiceVersionPage>
  readInvoiceVersionPdf(input: PegolottiInvoiceVersionDocumentRequest): Promise<string>
  previewInvoiceReview(input: PegolottiInvoiceReviewRequest): Promise<PegolottiInvoiceReview>
  confirmInvoiceCorrection(
    input: PegolottiInvoiceCorrectionRequest
  ): Promise<PegolottiInvoiceCorrectionReceipt>
  invoiceProductProcessing(
    input: InvoiceProductProcessingRequest
  ): Promise<InvoiceProductProcessingReceipt | null>
  openInvoiceProductProcessing(input: InvoiceProductProcessingOpenRequest): Promise<{
    sessionId: string
    worktreeId: string
    itemId: string
  } | null>
  importInvoices(
    supplierId: PegolottiLiveSupplierId,
    scope?: PegolottiInvoiceImportScope
  ): Promise<PegolottiManualInvoiceImportResult>
  setSupplierAgentAccess(
    botId: string,
    enabled: boolean,
    supplierId: PegolottiLiveSupplierId
  ): Promise<void>
  listMissions(): Promise<PegolottiMission[]>
  missionHistory(query: PegolottiMissionHistoryQuery): Promise<PegolottiMissionHistoryPage>
  createMission(input: PegolottiMissionInput): Promise<PegolottiMission>
  openMissionFolder(id: string): Promise<void>
  recipeArchive: PegolottiRecipeArchiveApi
  supplierDiscovery: PegolottiSupplierDiscoveryApi
  posSandbox: PegolottiPosSandboxApi
}
