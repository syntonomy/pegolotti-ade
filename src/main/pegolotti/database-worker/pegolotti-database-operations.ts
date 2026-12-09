import type { PegolottiDatabaseDomains } from './pegolotti-database-domains'

type MethodKeys<T> = {
  [K in keyof T]: T[K] extends (...args: never[]) => unknown ? K : never
}[keyof T]

export const PEGOLOTTI_DATABASE_OPERATIONS = {
  suppliers: [
    'metadata',
    'invoicePath',
    'readInvoicePdf',
    'setSupplierIdentity',
    'snapshot',
    'supplierRecords',
    'invoiceRecord',
    'reconstructedOrderId',
    'mobileOrders',
    'supplierMobileOverview',
    'supplierMobileInvoicePdf',
    'searchCatalogue',
    'runHistory',
    'run',
    'readSupplierAutomation',
    'invoice',
    'importManualInvoices',
    'invoiceImportAccountKey',
    'pendingInvoiceIds',
    'invoiceAnalysis',
    'invoiceAnalysisReference',
    'invoiceAnalysisProgress',
    'invoiceAnalysisBacklog',
    'parkInvoiceAnalysis',
    'saveInvoiceAnalysis',
    'setMonitoring',
    'usesNativeScheduler',
    'usesDailyScheduleCadence',
    'markNativeScheduler',
    'boundAccount',
    'hasBoundAccount',
    'bindAccount',
    'collectionReferences',
    'resumeMonitoring',
    'completeRun',
    'forgetCancelledPortalOrder',
    'reconcileRestaurantPurchases',
    'recoverInterrupted',
    'scheduled',
    'beginRun',
    'failRun',
    'documentRecovery'
  ],
  restaurantStore: [
    'invalidatePurchases',
    'reconcilePurchases',
    'purchaseStatistics',
    'listProducts',
    'product',
    'catalogueProductTarget',
    'createProduct',
    'renameProduct',
    'linkOffer',
    'setDefaultOffer',
    'setAlternativeComment',
    'withdrawLink'
  ],
  productReview: [
    'delivery',
    'acknowledge',
    'dispatched',
    'interrupted',
    'articles',
    'progress',
    'completeArticle',
    'recordArticleRead',
    'recordSupplierSearch'
  ],
  productProposals: [
    'record',
    'applyReviewed',
    'review',
    'pendingForProduct',
    'pendingForProducts',
    'decide',
    'bindNativeVersion',
    'pendingNativeItems',
    'completion',
    'synchronized'
  ],
  basketDraft: ['read', 'save'],
  basketCarts: [
    'beginReviewToken',
    'issueReview',
    'consumeReview',
    'read',
    'save',
    'current',
    'saveApplication',
    'pending',
    'reserveWrite',
    'recordVerified'
  ],
  basketReceipts: ['record', 'find', 'latestTreasuryReceiptId', 'read'],
  recipeNeedBindings: ['read', 'bind'],
  recipeEdits: ['stageImport', 'importSource', 'create', 'local', 'localRecipes', 'read', 'save'],
  restaurantMenu: [
    'list',
    'stage',
    'save',
    'saveImport',
    'beginAgentImport',
    'cancelAgentImport',
    'pendingAgentImport',
    'completeAgentImport'
  ],
  commercialModules: [
    'readSettings',
    'readTreasury',
    'readInventory',
    'recordInventory',
    'read',
    'saveTreasury',
    'saveStorageZones'
  ],
  declaredCommercialConditions: [
    'read',
    'activeFor',
    'dispatchFor',
    'amendmentContext',
    'save',
    'importContract',
    'example',
    'propose',
    'confirm'
  ],
  supplierDiscovery: [
    'inbox',
    'product',
    'watchedProducts',
    'hasWatch',
    'listSearchProducts',
    'offers',
    'savePreference',
    'record',
    'markRead',
    'decide'
  ],
  invoiceCorrections: ['receipt', 'confirm'],
  invoiceDelegations: ['record', 'read', 'latest'],
  invoiceVersions: ['list', 'readPdf'],
  invoiceRelations: [
    'orderReview',
    'confirmOrder',
    'documentaryNet',
    'targets',
    'preview',
    'confirm'
  ],
  orderCatalogueCases: [
    'progress',
    'refresh',
    'captureChanges',
    'read',
    'readEvidence',
    'listPendingRefs',
    'readReceipt',
    'latestReviewSession',
    'ownsReviewSession',
    'readDelivery',
    'isCurrentDelivery',
    'reserveReviewDelivery',
    'parkReview',
    'recordPublicationAttempt',
    'retryRefs',
    'reserveRetry',
    'recordResult'
  ],
  invoiceDocuments: ['receipt', 'proof'],
  orderReviews: ['progress', 'incomplete'],
  catalogueProducts: [
    'invalidate',
    'checkSource',
    'recordSourceUnavailable',
    'recordSourceAvailable',
    'progress',
    'importProgress',
    'list',
    'product',
    'relatedProducts',
    'stockHistory',
    'canRefreshStock',
    'recordStockObservation',
    'recordDispatchObservation',
    'begin',
    'commitPage',
    'mark'
  ],
  promotions: [
    'hasProvisionedSchedule',
    'markScheduleProvisioned',
    'invalidate',
    'latest',
    'receipt',
    'periods',
    'list',
    'record'
  ],
  invoiceDownloadCadence: [
    'read',
    'readMetroBackfill',
    'set',
    'deferredFiles',
    'reserve',
    'finish',
    'recordUnavailable'
  ],
  metroInvoiceBackfill: ['boundAccount', 'read', 'start', 'update'],
  prices: [
    'history',
    'series',
    'timelineMovement',
    'documentMovement',
    'movements',
    'catalogueLinks'
  ],
  logs: [
    'recordConnectorReview',
    'incidentIds',
    'get',
    'maintenanceMetrics',
    'maintenance',
    'saveMaintenance',
    'automaticIncidents',
    'connectorDocumentIncidents',
    'list',
    'report'
  ],
  maintenanceDelivery: [
    'read',
    'readActive',
    'readSourceReview',
    'recordSourceReview',
    'recordValidation',
    'authorize',
    'recordObservation',
    'cancelUnstartedInstall'
  ],
  connectors: [
    'readWorkflow',
    'saveWorkflow',
    'stageNativeCandidate',
    'nativeCandidate',
    'activated',
    'read',
    'activeDelivery',
    'archived',
    'archiveOrigin',
    'previousDelivery',
    'readSchedulePause',
    'completeScheduleResume',
    'revisionForOrigin',
    'complete'
  ],
  connectorRegistration: ['reserve', 'read', 'readAll', 'save'],
  supplierLoginDestinations: ['readLoginDestination', 'rememberLoginDestination'],
  pos: ['execute']
} as const satisfies {
  [K in keyof PegolottiDatabaseDomains]: readonly MethodKeys<PegolottiDatabaseDomains[K]>[]
}

export type PegolottiDatabaseTarget = keyof typeof PEGOLOTTI_DATABASE_OPERATIONS

export const PEGOLOTTI_DATABASE_AUTHORITY_ARGUMENTS: Partial<
  Record<PegolottiDatabaseTarget, Record<string, readonly number[]>>
> = {
  restaurantMenu: { save: [1], saveImport: [1], beginAgentImport: [2], completeAgentImport: [2] },
  commercialModules: { recordInventory: [1], saveTreasury: [1], saveStorageZones: [1] },
  recipeEdits: { stageImport: [1], create: [1], save: [3] },
  recipeNeedBindings: { bind: [4] }
}
