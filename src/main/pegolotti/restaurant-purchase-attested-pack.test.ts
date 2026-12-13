import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'

const suppliers = [{ id: 'bullays', name: 'Fournisseur A', description: '' }] as const
const lotOf = (value: string) => ({ attributes: [{ name: 'Conditionnement par', value }] })

it('restores whole-carton quantities proven by a purchase or by the priced sale lot', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restored-pack-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, suppliers)
    const { scanId } = storage.catalogueProducts.begin('bullays')
    storage.catalogueProducts.commitPage('bullays', scanId, {
      nextCursor: null,
      products: [
        { id: '2791', name: 'PERRIER BTE 33CL X24', amountCents: 1104 },
        { id: '2792', name: 'SPRITE BTE 33CL X24', amountCents: 1320 },
        { id: '2793', name: 'SEVEN UP BTE 33CL X24', amountCents: 1320, ...lotOf('24') },
        { id: '2794', name: 'ORANGINA BTE 33CL X24', amountCents: 1320, ...lotOf('6') },
        { id: '2795', name: 'FANTA BTE 33CL X24', amountCents: 1320, ...lotOf('24') }
      ]
    })
    db = new Database(join(root, 'suppliers.sqlite3'))
    db.exec(`INSERT INTO restaurantProducts(id,name,searchName,unit,createdAt,nameOrigin) VALUES
      ('perrier','Perrier','perrier','l','2026-11-20','manual'),
      ('sprite','Sprite','sprite','l','2026-11-20','manual'),
      ('seven','Seven Up','seven','l','2026-11-20','manual'),
      ('orangina','Orangina','orangina','l','2026-11-20','manual'),
      ('fanta','Fanta','fanta','l','2026-11-20','manual')`)
    for (const [id, productId, supplierProductId, quantity, provenance, endedAt] of [
      ['perrier-purchase', 'perrier', '2791', 7.92, 'purchase', '2026-12-09'],
      ['perrier-agent', 'perrier', '2791', null, 'catalogue', null],
      ['sprite-purchase', 'sprite', '2792', 0.33, 'purchase', '2026-12-09'],
      ['sprite-agent', 'sprite', '2792', null, 'catalogue', null],
      ['seven-purchase', 'seven', '2793', 0.33, 'purchase', null],
      ['orangina-purchase', 'orangina', '2794', 0.33, 'purchase', null],
      ['fanta-agent', 'fanta', '2795', null, 'catalogue', null]
    ] as const) {
      db.prepare(`INSERT INTO restaurantProductOffers
        (id,productId,supplierId,supplierProductId,kind,quantityPerPack,linkedAt,endedAt,offerWhenLinked,provenance)
        SELECT ?,?,supplierId,id,'exact',?,?,?,document,?
        FROM supplierCatalogueProducts WHERE supplierId='bullays' AND id=?`).run(
        id,
        productId,
        quantity,
        provenance === 'purchase' ? '2026-11-20' : '2026-12-09',
        endedAt,
        provenance,
        supplierProductId
      )
    }
    storage.restaurantStore.productProposals.repairReviewedConversions('products', ['bullays'])
    expect(
      db
        .prepare(
          `SELECT id,quantityPerPack FROM restaurantProductOffers WHERE endedAt IS NULL ORDER BY id`
        )
        .all()
    ).toEqual([
      { id: 'fanta-agent', quantityPerPack: 7.92 },
      { id: 'orangina-purchase', quantityPerPack: 0.33 },
      { id: 'perrier-agent', quantityPerPack: 7.92 },
      { id: 'seven-purchase', quantityPerPack: 7.92 },
      { id: 'sprite-agent', quantityPerPack: null }
    ])
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
