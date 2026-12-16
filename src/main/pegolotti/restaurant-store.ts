import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiPurchasePeriod } from '../../shared/pegolotti-purchase-statistics'
import type {
  PegolottiStoreOfferInput,
  PegolottiStoreProduct,
  PegolottiStoreProductDetails,
  PegolottiStoreProductInput,
  PegolottiStoreReplacementRules,
  PegolottiStoreSearchSettings
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readRestaurantPurchaseStatistics } from './restaurant-purchase-statistics'
import { readRestaurantPurchasedOffers } from './restaurant-purchased-offers'
import { readRestaurantHabitualNeeds } from './restaurant-habitual-needs'
import { reconcileRestaurantPurchaseProducts } from './restaurant-store-purchases'
import { readStoreComparisonCandidates } from './restaurant-store-comparison'
import { cleanAlternativeComment, linkRestaurantStoreOffer } from './restaurant-store-links-write'
import {
  canonicalRestaurantProductId,
  createStoreProduct,
  isVisibleStoreProduct,
  readProduct,
  readStoreMainOffers,
  readStoreProducts,
  renameStoreProduct
} from './restaurant-store-records'
import { RestaurantProductReview } from './restaurant-product-review'
import {
  RestaurantProductProposals,
  withdrawRestaurantProductProposal
} from './restaurant-product-proposals'
import {
  readRestaurantReplacementRules,
  writeRestaurantReplacementRules
} from './restaurant-replacement-rules'
import {
  keepRestaurantLegacyMerge,
  readRestaurantLegacyMerges,
  readRestaurantProductMerges,
  separateRestaurantProductMerge
} from './restaurant-product-merges'
import {
  readRestaurantStoreSearchSettings,
  writeRestaurantStoreSearchSettings
} from './restaurant-store-search-settings'
import {
  closeDefaultReference,
  selectSingleDefaultReferences,
  writeDefaultReference
} from './restaurant-store-reference-history'

export { initializeRestaurantStoreSchema } from './restaurant-store-schema'

export { readStoreOfferLink } from './restaurant-store-records'

export class RestaurantStore {
  private purchasesPending = true
  private catalogueRevision: string | undefined
  private lastCandidates:
    | { key: string; items: ReturnType<typeof readStoreComparisonCandidates> }
    | undefined

  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    /** Active connectors, or with `archived` the connectors the owner archived. */
    private readonly supplierIds: (archived?: boolean) => readonly PegolottiLiveSupplierId[]
  ) {}

  readonly invalidatePurchases = (): void => {
    this.purchasesPending = true
    this.lastCandidates = undefined
  }

  readonly reconcilePurchases = (): void => this.read(() => undefined)

  readonly productReview = new RestaurantProductReview(
    (work) => this.withDatabase(work),
    (work) => this.read(work),
    () => this.supplierIds(true)
  )
  readonly productProposals = new RestaurantProductProposals(
    (work) => this.withDatabase(work),
    this.invalidatePurchases
  )

  private read<T>(work: (db: Database) => T): T {
    return this.withDatabase((db) => {
      const supplierIds = this.supplierIds()
      const revision = JSON.stringify([
        supplierIds,
        db
          .prepare(`
        SELECT scanId, batches, status FROM supplierCatalogueImports ORDER BY supplierId
      `)
          .all()
      ])
      if (this.purchasesPending || this.catalogueRevision !== revision) {
        reconcileRestaurantPurchaseProducts(db, supplierIds)
        this.purchasesPending = false
        this.catalogueRevision = revision
        this.lastCandidates = undefined
      }
      return work(db)
    })
  }

  /** Read after the purchases are projected, so new articles bring their offers. */
  purchasedOffers(supplierId: PegolottiLiveSupplierId) {
    return this.read((db) => readRestaurantPurchasedOffers(db, supplierId))
  }

  purchaseStatistics(
    period: PegolottiPurchasePeriod,
    productId?: string,
    supplierIds?: ReadonlySet<PegolottiLiveSupplierId>
  ) {
    return this.read((db) => {
      db.exec('BEGIN')
      try {
        const canonicalId = productId && canonicalRestaurantProductId(db, productId)
        return readRestaurantPurchaseStatistics(db, period, undefined, canonicalId, supplierIds)
      } finally {
        db.exec('ROLLBACK')
      }
    })
  }

  /** Articles usually reordered by `today` (local calendar day), from the imported orders. */
  habitualNeeds(today: string) {
    return this.read((db) => readRestaurantHabitualNeeds(db, today))
  }

  listProducts(query = ''): PegolottiStoreProduct[] {
    return this.read((db) => readStoreProducts(db, query))
  }

  mainOffers() {
    return this.read(readStoreMainOffers)
  }

  product(productId: string): PegolottiStoreProductDetails | null {
    return this.read((db) => {
      const details = readProduct(db, productId)
      if (!details) {
        return null
      }
      const supplierIds = this.supplierIds()
      const key = JSON.stringify([details.product.id, supplierIds])
      if (this.lastCandidates?.key !== key) {
        this.lastCandidates = {
          key,
          items: readStoreComparisonCandidates(db, details, supplierIds)
        }
      }
      return { ...details, candidates: this.lastCandidates.items }
    })
  }

  catalogueProductTarget(
    supplierId: PegolottiLiveSupplierId,
    catalogueProductId: string
  ): string | null {
    if (!this.supplierIds().includes(supplierId)) {
      return null
    }
    return this.withDatabase((db) => {
      const matches = db
        .prepare(`
        SELECT product.id, product.name, product.searchName
        FROM restaurantProductOffers AS link
        JOIN restaurantProducts AS product ON product.id = link.productId
        JOIN supplierCatalogueProducts AS catalogue ON catalogue.supplierId = link.supplierId
          AND catalogue.id = link.supplierProductId
        WHERE link.supplierId = ? AND link.supplierProductId = ?
          AND link.kind = 'exact' AND link.endedAt IS NULL
        LIMIT 2
      `)
        .all(supplierId, catalogueProductId)
      const [product] = matches
      return matches.length === 1 &&
        product &&
        typeof product.id === 'string' &&
        isVisibleStoreProduct(product)
        ? product.id
        : null
    })
  }

  createProduct(input: PegolottiStoreProductInput): PegolottiStoreProduct {
    return this.withDatabase((db) => createStoreProduct(db, input))
  }

  renameProduct(productId: string, nextName: string): PegolottiStoreProduct {
    this.lastCandidates = undefined
    return this.read((db) => renameStoreProduct(db, productId, nextName))
  }

  linkOffer(request: PegolottiStoreOfferInput): PegolottiStoreProductDetails {
    return this.changeLinks(request.productId, (db, product) =>
      linkRestaurantStoreOffer(db, product, request)
    )
  }

  setDefaultOffer(productId: string, linkId: string): PegolottiStoreProductDetails {
    return this.changeLinks(
      productId,
      (db, details) => {
        if (details.defaultOfferLinkId !== linkId) {
          writeDefaultReference(db, details.product.id, linkId, new Date().toISOString())
        }
      },
      false
    )
  }

  setAlternativeComment(
    productId: string,
    linkId: string,
    comment: string
  ): PegolottiStoreProductDetails {
    return this.changeLinks(
      productId,
      (db, details) => {
        const result = db
          .prepare(`
        UPDATE restaurantProductOffers SET usageComment = ?
        WHERE productId = ? AND id = ? AND kind = 'alternative' AND endedAt IS NULL
      `)
          .run(cleanAlternativeComment(comment), details.product.id, linkId)
        if (!result.changes) {
          throw new Error('Cette référence alternative est introuvable.')
        }
      },
      false
    )
  }

  withdrawLink(productId: string, linkId: string): PegolottiStoreProductDetails {
    return this.changeLinks(productId, (db, product) => {
      const endedAt = new Date().toISOString()
      const result = db
        .prepare(`
        UPDATE restaurantProductOffers SET endedAt = ?
        WHERE productId = ? AND id = ? AND endedAt IS NULL
      `)
        .run(endedAt, product.product.id, linkId)
      if (result.changes) {
        if (product.defaultOfferLinkId === linkId) {
          closeDefaultReference(db, product.product.id, endedAt)
          selectSingleDefaultReferences(db, endedAt, product.product.id)
        }
        withdrawRestaurantProductProposal(db, linkId, endedAt)
      }
    })
  }

  replacementRules() {
    return this.withDatabase(readRestaurantReplacementRules)
  }

  setReplacementRules(rules: Omit<PegolottiStoreReplacementRules, 'updatedAt'>) {
    return this.withDatabase((db) => writeRestaurantReplacementRules(db, rules))
  }

  searchSettings() {
    return this.withDatabase(readRestaurantStoreSearchSettings)
  }

  setSearchSettings(settings: PegolottiStoreSearchSettings) {
    return this.withDatabase((db) => writeRestaurantStoreSearchSettings(db, settings))
  }

  legacyMerges() {
    return this.withDatabase(readRestaurantLegacyMerges)
  }

  keepLegacyMerge(sourceId: string) {
    return this.withDatabase((db) => {
      keepRestaurantLegacyMerge(db, sourceId)
      return readRestaurantLegacyMerges(db)
    })
  }

  productMerges(productId: string) {
    return this.read((db) =>
      readRestaurantProductMerges(db, canonicalRestaurantProductId(db, productId))
    )
  }

  separateMerge(productId: string, mergeId: string): PegolottiStoreProductDetails {
    return this.changeLinks(productId, (db, product) =>
      separateRestaurantProductMerge(db, product.product.id, mergeId)
    )
  }

  private changeLinks(
    productId: string,
    change: (db: Database, product: PegolottiStoreProductDetails) => void,
    purchasesChanged = true
  ): PegolottiStoreProductDetails {
    this.lastCandidates = undefined
    return this.read((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const product = readProduct(db, productId)
        if (!product) {
          throw new Error('Article du magasin introuvable.')
        }
        change(db, product)
        const updated = readProduct(db, productId)!
        db.exec('COMMIT')
        if (purchasesChanged) {
          this.invalidatePurchases()
        }
        return updated
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }
}
