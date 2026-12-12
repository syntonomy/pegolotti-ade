import { ipcRenderer } from 'electron'
import {
  PEGOLOTTI_BASKET_CART_ACTIVITY_CHANGED,
  PEGOLOTTI_BASKET_CART_ACTIVITY_CHANNEL
} from '../../shared/pegolotti-basket-carts'
import { PEGOLOTTI_BASKET_DRAFT_CHANGED } from '../../shared/pegolotti-basket-draft-edit'
import { PEGOLOTTI_PORTAL_PREVIEW_CHANNEL } from '../../shared/pegolotti-portal-preview'
import { PEGOLOTTI_ORCHESTRATED_WORK_CHANNEL } from '../../shared/pegolotti-orchestrated-work'
import type { PegolottiApi } from './pegolotti-api'
import { pegolottiCartApi } from './pegolotti-cart-bridge'
import { pegolottiDiscoveryApi } from './pegolotti-discovery-bridge'
import { pegolottiAiSharingApi, supplierCredentialsApi } from './pegolotti-ai-sharing-bridge'
import { pegolottiRestaurantMenuApi } from './pegolotti-restaurant-menu-bridge'

export const pegolottiApi: PegolottiApi = {
  ...pegolottiAiSharingApi,
  supplierDirectory: () => ipcRenderer.invoke('pegolotti:supplierDirectory'),
  commercialExtensions: () => ipcRenderer.invoke('pegolotti:commercialExtensions'),
  installCommercialExtension: (id) =>
    ipcRenderer.invoke('pegolotti:installCommercialExtension', id),
  purchaseStatistics: (profileId, period, supplierId) =>
    ipcRenderer.invoke('pegolotti:statistics:purchases', profileId, period, supplierId),
  commercialModules: {
    read: (profileId, module) =>
      ipcRenderer.invoke('pegolotti:commercialModules:read', profileId, module),
    saveStorageZones: (profileId, input) =>
      ipcRenderer.invoke('pegolotti:commercialModules:saveStorageZones', profileId, input),
    saveTreasury: (profileId, input) =>
      ipcRenderer.invoke('pegolotti:commercialModules:saveTreasury', profileId, input),
    readInventory: (profileId, productId, before) =>
      ipcRenderer.invoke('pegolotti:commercialModules:readInventory', profileId, productId, before),
    recordInventory: (profileId, input) =>
      ipcRenderer.invoke('pegolotti:commercialModules:recordInventory', profileId, input)
  },
  restaurantStore: {
    purchaseStatistics: (period, scope) =>
      ipcRenderer.invoke('pegolotti:restaurantStore:purchaseStatistics', period, scope),
    listProducts: (query) => ipcRenderer.invoke('pegolotti:restaurantStore:listProducts', query),
    product: (id) => ipcRenderer.invoke('pegolotti:restaurantStore:product', id),
    compareOffers: (target) =>
      ipcRenderer.invoke('pegolotti:restaurantStore:compareOffers', target),
    createProduct: (input) => ipcRenderer.invoke('pegolotti:restaurantStore:createProduct', input),
    renameProduct: (productId, name) =>
      ipcRenderer.invoke('pegolotti:restaurantStore:renameProduct', productId, name),
    linkOffer: (input) => ipcRenderer.invoke('pegolotti:restaurantStore:linkOffer', input),
    setDefaultOffer: (productId, linkId) =>
      ipcRenderer.invoke('pegolotti:restaurantStore:setDefaultOffer', productId, linkId),
    setAlternativeComment: (productId, linkId, comment) =>
      ipcRenderer.invoke(
        'pegolotti:restaurantStore:setAlternativeComment',
        productId,
        linkId,
        comment
      ),
    withdrawLink: (productId, linkId) =>
      ipcRenderer.invoke('pegolotti:restaurantStore:withdrawLink', productId, linkId),
    proposalReview: (profileId, uid) =>
      ipcRenderer.invoke('pegolotti:restaurantStore:proposalReview', profileId, uid),
    decideProposal: (input) => ipcRenderer.invoke('pegolotti:restaurantStore:decideProposal', input)
  },
  supplierDiscovery: pegolottiDiscoveryApi,
  browserExtension: {
    status: () => ipcRenderer.invoke('pegolotti:browserExtension:status'),
    createPairing: () => ipcRenderer.invoke('pegolotti:browserExtension:createPairing'),
    setMode: (mode) => ipcRenderer.invoke('pegolotti:browserExtension:setMode', mode),
    revoke: () => ipcRenderer.invoke('pegolotti:browserExtension:revoke')
  },
  logs: (filters) => ipcRenderer.invoke('pegolotti:logs', filters),
  maintenanceSettings: () => ipcRenderer.invoke('pegolotti:maintenanceSettings'),
  requestConnector: (input) => ipcRenderer.invoke('pegolotti:requestConnector', input),
  requestConnectorReview: (input) => ipcRenderer.invoke('pegolotti:requestConnectorReview', input),
  connectorRequests: () => ipcRenderer.invoke('pegolotti:connectorRequests'),
  cancelConnectorRequest: (target) =>
    ipcRenderer.invoke('pegolotti:cancelConnectorRequest', target),
  retryConnectorRequest: (target) => ipcRenderer.invoke('pegolotti:retryConnectorRequest', target),
  orchestratedWork: () => ipcRenderer.invoke(PEGOLOTTI_ORCHESTRATED_WORK_CHANNEL),
  connectorLifecycle: (input) => ipcRenderer.invoke('pegolotti:connectorLifecycle', input),
  archiveConnector: (input) => ipcRenderer.invoke('pegolotti:archiveConnector', input),
  restoreConnector: (input) => ipcRenderer.invoke('pegolotti:restoreConnector', input),
  inspectConnectorCandidate: (taskId) =>
    ipcRenderer.invoke('pegolotti:inspectConnectorCandidate', taskId),
  readConnectorPortalStatus: (taskId) =>
    ipcRenderer.invoke('pegolotti:readConnectorPortalStatus', taskId),
  openConnectorPortal: (taskId) => ipcRenderer.invoke('pegolotti:openConnectorPortal', taskId),
  basketDraft: () => ipcRenderer.invoke('pegolotti:basketDraft'),
  saveBasketDraft: (input) => ipcRenderer.invoke('pegolotti:saveBasketDraft', input),
  onBasketDraftChange: (callback) => {
    const listener = (_event: unknown, profileId: string) => callback(profileId)
    ipcRenderer.on(PEGOLOTTI_BASKET_DRAFT_CHANGED, listener)
    return () => ipcRenderer.removeListener(PEGOLOTTI_BASKET_DRAFT_CHANGED, listener)
  },
  basketReceipt: (target) => ipcRenderer.invoke('pegolotti:basketReceipt', target),
  approvePurchasingAccess: (input) =>
    ipcRenderer.invoke('pegolotti:approvePurchasingAccess', input),
  treasuryProjection: (target) => ipcRenderer.invoke('pegolotti:treasuryProjection', target),
  prepareTreasuryAssistant: (target) =>
    ipcRenderer.invoke('pegolotti:prepareTreasuryAssistant', target),
  calculateBasket: (input, scope) => ipcRenderer.invoke('pegolotti:calculateBasket', input, scope),
  previewBasketCarts: (scope) => ipcRenderer.invoke('pegolotti:previewBasketCarts', scope),
  applyBasketCarts: (scope) => ipcRenderer.invoke('pegolotti:applyBasketCarts', scope),
  basketCartActivity: () => ipcRenderer.invoke(PEGOLOTTI_BASKET_CART_ACTIVITY_CHANNEL),
  onBasketCartActivity: (callback) => {
    const listener = (_event: unknown, update: Parameters<typeof callback>[0]): void =>
      callback(update)
    ipcRenderer.on(PEGOLOTTI_BASKET_CART_ACTIVITY_CHANGED, listener)
    return () => ipcRenderer.removeListener(PEGOLOTTI_BASKET_CART_ACTIVITY_CHANGED, listener)
  },
  calculateDemoBasket: (input) => ipcRenderer.invoke('pegolotti:calculateDemoBasket', input),
  fillDemoBasketCarts: (input) => ipcRenderer.invoke('pegolotti:fillDemoBasketCarts', input),
  maintenanceConversations: () => ipcRenderer.invoke('pegolotti:maintenanceConversations'),
  setupMaintenance: (input) => ipcRenderer.invoke('pegolotti:setupMaintenance', input),
  openMaintenanceTask: (logId) => ipcRenderer.invoke('pegolotti:openMaintenanceTask', logId),
  startMaintenanceWorker: (logId) => ipcRenderer.invoke('pegolotti:startMaintenanceWorker', logId),
  inspectMaintenanceCandidate: (logId) =>
    ipcRenderer.invoke('pegolotti:inspectMaintenanceCandidate', logId),
  importSignedRelease: (logId, expected) =>
    ipcRenderer.invoke('pegolotti:importSignedRelease', logId, expected),
  installSignedRelease: (logId, expected) =>
    ipcRenderer.invoke('pegolotti:installSignedRelease', logId, expected),
  reportReleaseStartup: (profileId) =>
    ipcRenderer.invoke('pegolotti:reportReleaseStartup', profileId),
  onLogsChange: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on('pegolotti:logsChanged', listener)
    return () => {
      ipcRenderer.removeListener('pegolotti:logsChanged', listener)
    }
  },
  snapshot: () => ipcRenderer.invoke('pegolotti:snapshot'),
  supplierRecords: (view) => ipcRenderer.invoke('pegolotti:supplierRecords', view),
  reconstructedOrderId: (scope) => ipcRenderer.invoke('pegolotti:reconstructedOrderId', scope),
  invoiceRecord: (scope) => ipcRenderer.invoke('pegolotti:invoiceRecord', scope),
  metroInvoiceBackfill: () => ipcRenderer.invoke('pegolotti:metroInvoiceBackfill'),
  supplierInvoiceAnalysisProgress: (supplierId) =>
    ipcRenderer.invoke('pegolotti:supplierInvoiceAnalysisProgress', supplierId),
  resumeSupplierInvoiceAnalysis: (scope) =>
    ipcRenderer.invoke('pegolotti:resumeSupplierInvoiceAnalysis', scope),
  invoiceAnalysisActivity: () => ipcRenderer.invoke('pegolotti:invoiceAnalysisActivity'),
  invoiceDelegationLink: (request) =>
    ipcRenderer.invoke('pegolotti:invoiceDelegationLink', request),
  nativeDelegationStatus: (request) =>
    ipcRenderer.invoke('pegolotti:nativeDelegationStatus', request),
  invoiceDelegationActivity: () => ipcRenderer.invoke('pegolotti:invoiceDelegationActivity'),
  onInvoiceDelegationRecorded: (callback) => {
    const listener = (_event: unknown, profileId: string): void => callback(profileId)
    ipcRenderer.on('pegolotti:invoiceDelegationRecorded', listener)
    return () => ipcRenderer.removeListener('pegolotti:invoiceDelegationRecorded', listener)
  },
  onInvoiceAnalysisActivity: (callback) => {
    const listener = (_event: unknown, update: Parameters<typeof callback>[0]): void =>
      callback(update)
    ipcRenderer.on('pegolotti:invoiceAnalysisActivityChanged', listener)
    return () => ipcRenderer.removeListener('pegolotti:invoiceAnalysisActivityChanged', listener)
  },
  productReviewActivity: () => ipcRenderer.invoke('pegolotti:productReviewActivity'),
  supplierCollectionActivity: () => ipcRenderer.invoke('pegolotti:supplierCollectionActivity'),
  supplierWorkDetail: (supplierId) =>
    ipcRenderer.invoke('pegolotti:supplierWorkDetail', supplierId),
  readDeclaredCommercialConditions: (request) =>
    ipcRenderer.invoke('pegolotti:readDeclaredCommercialConditions', request),
  saveDeclaredCommercialConditions: (request) =>
    ipcRenderer.invoke('pegolotti:saveDeclaredCommercialConditions', request),
  importDeclaredCommercialContract: (request) =>
    ipcRenderer.invoke('pegolotti:importDeclaredCommercialContract', request),
  loadDeclaredCommercialConditionsExample: (request) =>
    ipcRenderer.invoke('pegolotti:loadDeclaredCommercialConditionsExample', request),
  confirmDeclaredCommercialConditions: (request) =>
    ipcRenderer.invoke('pegolotti:confirmDeclaredCommercialConditions', request),
  prepareCommercialConditionsAssistant: (request) =>
    ipcRenderer.invoke('pegolotti:prepareCommercialConditionsAssistant', request),
  onProductReviewActivity: (callback) => {
    const listener = (_event: unknown, update: Parameters<typeof callback>[0]): void =>
      callback(update)
    ipcRenderer.on('pegolotti:productReviewActivityChanged', listener)
    return () => ipcRenderer.removeListener('pegolotti:productReviewActivityChanged', listener)
  },
  portalPreview: (request) => ipcRenderer.invoke(PEGOLOTTI_PORTAL_PREVIEW_CHANNEL, request),
  priceMovements: (days, source) => ipcRenderer.invoke('pegolotti:priceMovements', days, source),
  priceSeries: (query) => ipcRenderer.invoke('pegolotti:priceSeries', query),
  portalPriceMovement: (focus) => ipcRenderer.invoke('pegolotti:portalPriceMovement', focus),
  documentPriceMovement: (focus) => ipcRenderer.invoke('pegolotti:documentPriceMovement', focus),
  openSupplierOrderPortal: (input) =>
    ipcRenderer.invoke('pegolotti:openSupplierOrderPortal', input),
  catalogueProducts: (supplierId, params) =>
    ipcRenderer.invoke('pegolotti:catalogueProducts', supplierId, params),
  catalogueProductImage: (supplierId, productId) =>
    ipcRenderer.invoke('pegolotti:catalogueProductImage', supplierId, productId),
  cataloguePromotionPeriods: (input) =>
    ipcRenderer.invoke('pegolotti:cataloguePromotionPeriods', input),
  cataloguePriceLinks: (input) => ipcRenderer.invoke('pegolotti:cataloguePriceLinks', input),
  catalogueStockHistory: (input) => ipcRenderer.invoke('pegolotti:catalogueStockHistory', input),
  catalogueRelatedProducts: (input) =>
    ipcRenderer.invoke('pegolotti:catalogueRelatedProducts', input),
  catalogueStoreTarget: (input) => ipcRenderer.invoke('pegolotti:catalogueStoreTarget', input),
  checkCatalogueLiveOffer: (input) =>
    ipcRenderer.invoke('pegolotti:checkCatalogueLiveOffer', input),
  importCatalogue: (supplierId) => ipcRenderer.invoke('pegolotti:importCatalogue', supplierId),
  ...pegolottiCartApi,
  codexReadiness: () => ipcRenderer.invoke('pegolotti:codexReadiness'),
  supplierAutomation: (supplierId) =>
    ipcRenderer.invoke('pegolotti:supplierAutomation', supplierId),
  invoiceCadence: (supplierId) => ipcRenderer.invoke('pegolotti:invoiceCadence', supplierId),
  setInvoiceCadence: (supplierId, settings) =>
    ipcRenderer.invoke('pegolotti:setInvoiceCadence', supplierId, settings),
  onSupplierChange: (callback) => {
    const listener = (_event: unknown, supplierId: Parameters<typeof callback>[0]): void =>
      callback(supplierId)
    ipcRenderer.on('pegolotti:supplierChanged', listener)
    return () => {
      ipcRenderer.removeListener('pegolotti:supplierChanged', listener)
    }
  },
  connect: (supplierId) => ipcRenderer.invoke('pegolotti:connect', supplierId),
  checkConnection: (supplierId) => ipcRenderer.invoke('pegolotti:checkConnection', supplierId),
  sync: (supplierId) => ipcRenderer.invoke('pegolotti:sync', supplierId),
  setMonitoring: (supplierId, enabled) =>
    ipcRenderer.invoke('pegolotti:setMonitoring', supplierId, enabled),
  openInvoice: (invoiceId) => ipcRenderer.invoke('pegolotti:openInvoice', invoiceId),
  readInvoicePdf: (invoiceId, scope) =>
    ipcRenderer.invoke('pegolotti:readInvoicePdf', invoiceId, ...(scope ? [scope] : [])),
  invoiceVersions: (input) => ipcRenderer.invoke('pegolotti:invoiceVersions', input),
  readInvoiceVersionPdf: (input) => ipcRenderer.invoke('pegolotti:readInvoiceVersionPdf', input),
  invoiceRelationTargets: (input) => ipcRenderer.invoke('pegolotti:invoiceRelationTargets', input),
  previewInvoiceRelation: (input) => ipcRenderer.invoke('pegolotti:previewInvoiceRelation', input),
  confirmInvoiceRelation: (input) => ipcRenderer.invoke('pegolotti:confirmInvoiceRelation', input),
  invoiceOrderReview: (input) => ipcRenderer.invoke('pegolotti:invoiceOrderReview', input),
  confirmInvoiceOrder: (input) => ipcRenderer.invoke('pegolotti:confirmInvoiceOrder', input),
  invoiceDocumentaryNet: (input) => ipcRenderer.invoke('pegolotti:invoiceDocumentaryNet', input),
  previewInvoiceReview: (input) => ipcRenderer.invoke('pegolotti:previewInvoiceReview', input),
  confirmInvoiceCorrection: (input) =>
    ipcRenderer.invoke('pegolotti:confirmInvoiceCorrection', input),
  invoiceProductProcessing: (input) =>
    ipcRenderer.invoke('pegolotti:invoiceProductProcessing', input),
  openInvoiceProductProcessing: (input) =>
    ipcRenderer.invoke('pegolotti:openInvoiceProductProcessing', input),
  listIncompleteProductOrderCases: (input) =>
    ipcRenderer.invoke('pegolotti:listIncompleteProductOrderCases', input),
  openProductOrderCase: (input) => ipcRenderer.invoke('pegolotti:openProductOrderCase', input),
  pickInvoiceChatAttachment: (input) =>
    ipcRenderer.invoke('pegolotti:pickInvoiceChatAttachment', input),
  invoiceChatImport: {
    invoiceChatImportFromMessage: (input) =>
      ipcRenderer.invoke('pegolotti:invoiceChatImportFromMessage', input),
    invoiceChatImportTargets: (input) =>
      ipcRenderer.invoke('pegolotti:invoiceChatImportTargets', input),
    confirmInvoiceChatImport: (input) =>
      ipcRenderer.invoke('pegolotti:confirmInvoiceChatImport', input)
  },
  importInvoices: (supplierId, scope) =>
    ipcRenderer.invoke('pegolotti:importInvoices', supplierId, ...(scope ? [scope] : [])),
  getWebPairingAvailability: () => ipcRenderer.invoke('pegolotti:getWebPairingAvailability'),
  createWebPairing: (target) => ipcRenderer.invoke('pegolotti:createWebPairing', target),
  listWebDevices: () => ipcRenderer.invoke('pegolotti:listWebDevices'),
  revokeWebDevice: (deviceId) => ipcRenderer.invoke('pegolotti:revokeWebDevice', deviceId),
  whatsApp: {
    status: () => ipcRenderer.invoke('pegolotti:whatsapp:status'),
    connect: (key) => ipcRenderer.invoke('pegolotti:whatsapp:connect', key),
    disconnect: () => ipcRenderer.invoke('pegolotti:whatsapp:disconnect'),
    personalStatus: () => ipcRenderer.invoke('pegolotti:whatsapp:personal:status'),
    pairPersonal: () => ipcRenderer.invoke('pegolotti:whatsapp:personal:pair'),
    disconnectPersonal: () => ipcRenderer.invoke('pegolotti:whatsapp:personal:disconnect')
  },
  supplierCredentials: supplierCredentialsApi,
  prepareMainAssistant: () => ipcRenderer.invoke('pegolotti:prepareMainAssistant'),
  registerChatDraft: (input) => ipcRenderer.invoke('pegolotti:registerChatDraft', input),
  prepareInvoicesAssistant: () => ipcRenderer.invoke('pegolotti:prepareInvoicesAssistant'),
  prepareStocksAssistant: () => ipcRenderer.invoke('pegolotti:prepareStocksAssistant'),
  prepareOrdersAssistant: () => ipcRenderer.invoke('pegolotti:prepareOrdersAssistant'),
  prepareSuppliersAssistant: () => ipcRenderer.invoke('pegolotti:prepareSuppliersAssistant'),
  prepareProductsAssistant: () => ipcRenderer.invoke('pegolotti:prepareProductsAssistant'),
  preparePurchasingAssistant: () => ipcRenderer.invoke('pegolotti:preparePurchasingAssistant'),
  preparePriceWatchAssistant: () => ipcRenderer.invoke('pegolotti:preparePriceWatchAssistant'),
  createAssistant: (args) => ipcRenderer.invoke('pegolotti:createAssistant', args),
  prepareVariationAssistant: (args) =>
    ipcRenderer.invoke('pegolotti:prepareVariationAssistant', args),
  setSupplierAgentAccess: (botId, enabled, supplierId) =>
    ipcRenderer.invoke('pegolotti:setSupplierAgentAccess', botId, enabled, supplierId),
  listMissions: () => ipcRenderer.invoke('pegolotti:listMissions'),
  missionHistory: (query) => ipcRenderer.invoke('pegolotti:missionHistory', query),
  createMission: (input) => ipcRenderer.invoke('pegolotti:createMission', input),
  openMissionFolder: (id) => ipcRenderer.invoke('pegolotti:openMissionFolder', id),
  posSandbox: {
    read: (input) => ipcRenderer.invoke('pegolotti:posSandbox:read', input),
    apply: (input) => ipcRenderer.invoke('pegolotti:posSandbox:apply', input),
    report: (input) => ipcRenderer.invoke('pegolotti:posSandbox:report', input),
    exportCsv: (input) => ipcRenderer.invoke('pegolotti:posSandbox:exportCsv', input)
  },
  restaurantMenu: pegolottiRestaurantMenuApi,
  recipeArchive: {
    prepareAssistant: () => ipcRenderer.invoke('pegolotti:prepareRecipesAssistant'),
    create: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:create', input),
    stageImport: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:stageImport', input),
    recipes: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:recipes', input),
    detail: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:detail', input),
    bindIngredient: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:bindIngredient', input),
    saveEdit: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:saveEdit', input),
    estimateCost: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:estimateCost', input),
    previewNeeds: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:previewNeeds', input),
    confirmNeeds: (input) => ipcRenderer.invoke('pegolotti:recipeArchive:confirmNeeds', input)
  }
}
