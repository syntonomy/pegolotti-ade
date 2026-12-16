import type {
  PEGOLOTTI_DATABASE_OPERATIONS,
  PegolottiDatabaseTarget
} from './pegolotti-database-operations'

export const CONNECTOR_READ_OPERATIONS = [
  'readWorkflow',
  'readLatestWorkflow',
  'readOriginWorkflows',
  'hasOpenCartRecovery',
  'readOpenCartRecoveryWorkflows',
  'readRecoveryPauses',
  'nativeCandidate',
  'activated',
  'read',
  'deliveryOutcomes',
  'activeDelivery',
  'archived',
  'previousDelivery',
  'readSchedulePause',
  'revisionForOrigin'
] as const satisfies readonly (typeof PEGOLOTTI_DATABASE_OPERATIONS.connectors)[number][]

const READS: Partial<Record<PegolottiDatabaseTarget, readonly string[]>> = {
  suppliers: [
    'metadata',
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
    'invoiceImportAccountKey',
    'pendingInvoiceIds',
    'invoiceAnalysis',
    'invoiceAnalysisReference',
    'invoiceAnalysisProgress',
    'invoiceAnalysisBacklog',
    'usesNativeScheduler',
    'usesDailyScheduleCadence',
    'boundAccount',
    'hasBoundAccount',
    'collectionReferences',
    'scheduled',
    'invoicePath',
    'readInvoicePdf'
  ],
  restaurantStore: [
    'purchaseStatistics',
    'habitualNeeds',
    'listProducts',
    'mainOffers',
    'product',
    'catalogueProductTarget'
  ],
  productReview: ['articles', 'hasResult', 'historicalSuppliers', 'cataloguedSuppliers'],
  productProposals: [
    'review',
    'pendingForProduct',
    'pendingForProducts',
    'publishedRequests',
    'pendingNativeItems',
    'completion'
  ],
  basketDraft: ['read', 'readPreferences'],
  basketCarts: ['read', 'current', 'pending'],
  basketReceipts: ['find', 'latestTreasuryReceiptId', 'read'],
  recipeNeedBindings: ['read'],
  recipeEdits: ['importSource', 'local', 'localRecipes', 'read'],
  restaurantMenu: ['list', 'pendingAgentImport'],
  commercialModules: ['readSettings', 'readTreasury', 'readInventory', 'read'],
  declaredCommercialConditions: ['read', 'activeFor', 'dispatchFor', 'amendmentContext'],
  supplierDiscovery: [
    'inbox',
    'product',
    'watchedProducts',
    'hasWatch',
    'listSearchProducts',
    'offers'
  ],
  invoiceCorrections: ['receipt'],
  invoiceDelegations: ['read', 'latest'],
  invoiceVersions: ['list', 'readPdf'],
  invoiceRelations: ['orderReview', 'documentaryNet', 'targets', 'preview'],
  orderCatalogueCases: [
    'progress',
    'read',
    'readEvidence',
    'listPendingRefs',
    'readReceipt',
    'latestReviewSession',
    'ownsReviewSession',
    'readDelivery',
    'isCurrentDelivery',
    'retryRefs'
  ],
  invoiceDocuments: ['receipt', 'proof'],
  orderReviews: ['progress', 'incomplete'],
  catalogueProducts: [
    'checkSource',
    'progress',
    'importProgress',
    'scanProducts',
    'list',
    'product',
    'relatedProducts',
    'graph',
    'stockHistory',
    'canRefreshStock'
  ],
  promotions: ['hasProvisionedSchedule', 'latest', 'receipt', 'periods', 'list'],
  invoiceDownloadCadence: ['read', 'deferredFiles', 'deferredPasses', 'portalWait'],
  prices: [
    'history',
    'series',
    'timelineMovement',
    'documentMovement',
    'movements',
    'catalogueLinks'
  ],
  logs: [
    'incidentIds',
    'get',
    'maintenanceMetrics',
    'maintenance',
    'automaticIncidents',
    'connectorDocumentIncidents',
    'list'
  ],
  maintenanceDelivery: ['read', 'readActive', 'readSourceReview'],
  connectors: CONNECTOR_READ_OPERATIONS,
  connectorRegistration: ['read', 'readAll'],
  supplierLoginDestinations: ['readLoginDestination']
}

export function isPegolottiDatabaseRead(
  target: PegolottiDatabaseTarget,
  operation: string
): boolean {
  return READS[target]?.includes(operation) === true
}
