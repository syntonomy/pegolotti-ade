import type { PegolottiCatalogueApi } from '../../../../preload/api/pegolotti-catalogue-api'

export type PegolottiCatalogueViewApi = PegolottiCatalogueApi &
  Pick<
    NonNullable<Window['api']['pegolotti']>,
    | 'supplierDirectory'
    | 'onSupplierChange'
    | 'supplierAutomation'
    | 'connect'
    | 'importCatalogue'
    | 'readSupplierCart'
    | 'setCatalogueCartQuantity'
    | 'prepareSuppliersAssistant'
  > &
  Partial<Pick<NonNullable<Window['api']['pegolotti']>, 'connectorRequests' | 'onLogsChange'>>
