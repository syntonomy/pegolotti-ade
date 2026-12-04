import { SupplierStorage } from '../supplier-storage'
import { PegolottiLogStore } from '../pegolotti-logs'
import { PegolottiConnectorActivationStore } from '../connector-activation-store'
import { SupplierLoginDestinationStore } from '../supplier-login-destination-store'
import {
  readPegolottiConnectorCoordinator,
  readPegolottiConnectorCoordinators,
  reservePegolottiConnectorSession,
  savePegolottiConnectorCoordinator
} from '../connector-authoring-registration'
import { openPosSandboxStore } from '../pos-sandbox-store'
import type { PegolottiDatabaseEvent, PegolottiDatabaseScope } from './pegolotti-database-protocol'
import type { PegolottiDatabaseTarget } from './pegolotti-database-operations'

export class PegolottiDatabaseStores {
  private storage?: SupplierStorage
  private logs?: PegolottiLogStore
  private connectors?: PegolottiConnectorActivationStore
  private loginDestinations?: SupplierLoginDestinationStore

  constructor(
    private readonly scope: PegolottiDatabaseScope,
    private readonly emit: (event: PegolottiDatabaseEvent) => void
  ) {}

  suppliers(): SupplierStorage {
    if (!this.storage) {
      const storage = new SupplierStorage(
        this.scope.root,
        this.scope.suppliers ?? [],
        (event) => this.emit({ kind: 'report', event }),
        (supplierId) => this.emit({ kind: 'supplier', supplierId })
      )
      storage.basketDraft.onChange(() => this.emit({ kind: 'basket' }))
      storage.supplierDiscovery.onChanged(() => this.emit({ kind: 'discovery' }))
      this.storage = storage
    }
    return this.storage
  }

  journal(): PegolottiLogStore {
    this.logs ??= new PegolottiLogStore(this.scope.root, this.scope.build ?? '', (log) =>
      this.emit({ kind: 'log', log })
    )
    return this.logs
  }

  target(name: PegolottiDatabaseTarget): object {
    if (name === 'logs') {
      return this.journal()
    }
    if (name === 'maintenanceDelivery') {
      return this.journal().maintenanceDelivery
    }
    if (name === 'connectors') {
      this.connectors ??= new PegolottiConnectorActivationStore(this.scope.root)
      return this.connectors
    }
    if (name === 'supplierLoginDestinations') {
      this.loginDestinations ??= new SupplierLoginDestinationStore(this.scope.root)
      return this.loginDestinations
    }
    if (name === 'connectorRegistration') {
      return {
        reserve: (mode?: 'native') => reservePegolottiConnectorSession(this.scope.root, mode),
        read: () => readPegolottiConnectorCoordinator(this.scope.root),
        readAll: () => readPegolottiConnectorCoordinators(this.scope.root),
        save: (coordinator: Parameters<typeof savePegolottiConnectorCoordinator>[1]) =>
          savePegolottiConnectorCoordinator(this.scope.root, coordinator)
      }
    }
    const storage = this.suppliers()
    switch (name) {
      case 'suppliers':
        return storage
      case 'restaurantStore':
        return storage.restaurantStore
      case 'productReview':
        return storage.restaurantStore.productReview
      case 'productProposals':
        return storage.restaurantStore.productProposals
      case 'basketDraft':
        return storage.basketDraft
      case 'basketCarts':
        return storage.basketDraft.carts
      case 'basketReceipts':
        return storage.basketDraft.receipts
      case 'recipeNeedBindings':
        return storage.basketDraft.recipeNeedBindings
      case 'recipeEdits':
        return storage.basketDraft.recipeEdits
      case 'restaurantMenu':
        return storage.restaurantMenu
      case 'commercialModules':
        return storage.commercialModules
      case 'declaredCommercialConditions':
        return storage.declaredCommercialConditions
      case 'supplierDiscovery':
        return storage.supplierDiscovery
      case 'invoiceCorrections':
        return storage.invoiceCorrections
      case 'invoiceDelegations':
        return storage.invoiceDelegations
      case 'invoiceVersions':
        return storage.invoiceVersions
      case 'invoiceRelations':
        return storage.invoiceRelations
      case 'orderCatalogueCases':
        return storage.orderCatalogueCases
      case 'invoiceDocuments':
        return storage.orderCatalogueCases.invoiceDocuments
      case 'orderReviews':
        return storage.orderCatalogueCases.reviews
      case 'catalogueProducts':
        return storage.catalogueProducts
      case 'promotions':
        return storage.promotions
      case 'invoiceDownloadCadence':
        return storage.invoiceDownloads
      case 'metroInvoiceBackfill':
        return storage.metroInvoiceBackfill
      case 'prices':
        return storage.prices
      case 'pos':
        throw new Error('La caisse utilise sa portée de profil explicite.')
    }
  }

  async pos(args: unknown[], assertCurrent: () => void): Promise<unknown> {
    const [scope, operation, input] = args
    if (
      !scope ||
      typeof scope !== 'object' ||
      !('profileId' in scope) ||
      !('userDataPath' in scope) ||
      typeof scope.profileId !== 'string' ||
      typeof scope.userDataPath !== 'string'
    ) {
      throw new Error('La portée de la caisse est invalide.')
    }
    const execute = openPosSandboxStore({
      profileId: scope.profileId,
      userDataPath: scope.userDataPath,
      assertAccess: assertCurrent
    })
    if (typeof operation !== 'string') {
      throw new Error('L’opération de caisse est invalide.')
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the POS service validates the operation and its input before accessing its repository.
    return execute(operation as Parameters<typeof execute>[0], input)
  }
}
