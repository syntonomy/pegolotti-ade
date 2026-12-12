import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'

const suppliers = [{ id: 'bullays', name: 'Fournisseur A', description: '' }] as const

it('moves store links to the renumbered reference of the same catalogue product', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-renumbered-offers-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, suppliers)
    const scan = (products: { id: string; name: string; reference: string }[]) => {
      const { scanId } = storage.catalogueProducts.begin('bullays')
      storage.catalogueProducts.commitPage('bullays', scanId, { nextCursor: null, products })
    }
    scan([
      { id: '22', name: 'Fraisier', reference: '001' },
      { id: '23', name: 'Manguier', reference: '001' },
      { id: '24', name: 'Opéra', reference: '001' }
    ])
    db = new Database(join(root, 'suppliers.sqlite3'))
    db.exec(`INSERT INTO restaurantProducts(id,name,searchName,unit,createdAt,nameOrigin) VALUES
      ('fraisier','Fraisier','fraisier','piece','2026-12-07','purchase'),
      ('manguier','Manguier','manguier','piece','2026-12-07','purchase'),
      ('opera','Opéra','opera','piece','2026-12-07','purchase')`)
    const link = db.prepare(`INSERT INTO restaurantProductOffers
      (id,productId,supplierId,supplierProductId,kind,linkedAt,offerWhenLinked,provenance)
      SELECT ?,?,supplierId,id,'exact','2026-12-07',document,'purchase'
      FROM supplierCatalogueProducts WHERE supplierId='bullays' AND id=?`)
    link.run('fraisier-old', 'fraisier', '22')
    link.run('manguier-old', 'manguier', '23')
    link.run('opera-old', 'opera', '24')
    db.exec(`INSERT INTO restaurantProductDefaultReferences(productId,offerLinkId,offerDocument,startedAt)
      SELECT productId,id,offerWhenLinked,'2026-12-07' FROM restaurantProductOffers`)
    db.prepare(`INSERT INTO restaurantProductOffers
      (id,productId,supplierId,supplierProductId,kind,linkedAt,offerWhenLinked,provenance)
      VALUES ('manguier-new','manguier','bullays','23:0','exact','2026-12-09',?,'catalogue')`).run(
      JSON.stringify({ id: '23:0', supplierId: 'bullays', name: 'Manguier', reference: '001' })
    )
    db.prepare(`INSERT INTO restaurantProductOffers
      (id,productId,supplierId,supplierProductId,kind,linkedAt,offerWhenLinked,provenance,referenceLinkId)
      VALUES ('fraisier-pack','fraisier','bullays','90','exact','2026-12-08',?,'catalogue','fraisier-old')`).run(
      JSON.stringify({ id: '90', supplierId: 'bullays', name: 'Fraisier x6', reference: '009' })
    )
    scan([
      { id: '22:0', name: 'Fraisier', reference: '001' },
      { id: '23:0', name: 'Manguier', reference: '001' },
      { id: '24:0', name: 'Opéra', reference: '002' }
    ])

    storage.restaurantStore.reconcilePurchases()

    expect(
      db
        .prepare(`SELECT link.productId, link.supplierProductId, link.provenance,
          EXISTS (SELECT 1 FROM restaurantProductDefaultReferences AS selected
            WHERE selected.offerLinkId = link.id AND selected.endedAt IS NULL) AS isDefault
          FROM restaurantProductOffers AS link WHERE link.endedAt IS NULL
          ORDER BY link.productId, link.supplierProductId`)
        .all()
    ).toEqual([
      { productId: 'fraisier', supplierProductId: '22:0', provenance: 'purchase', isDefault: 1 },
      { productId: 'fraisier', supplierProductId: '90', provenance: 'catalogue', isDefault: 0 },
      { productId: 'manguier', supplierProductId: '23:0', provenance: 'catalogue', isDefault: 1 },
      { productId: 'opera', supplierProductId: '24', provenance: 'purchase', isDefault: 1 }
    ])
    expect(
      db
        .prepare(`SELECT reference.supplierProductId FROM restaurantProductOffers AS link
          JOIN restaurantProductOffers AS reference ON reference.id = link.referenceLinkId
          WHERE link.id = 'fraisier-pack'`)
        .get()
    ).toEqual({ supplierProductId: '22:0' })
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
