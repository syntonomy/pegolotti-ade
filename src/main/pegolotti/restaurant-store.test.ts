import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { initializeRestaurantStoreSchema, RestaurantStore } from './restaurant-store'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierCatalogueProduct } from './supplier-adapter'

it('opens only a unique active exact article for the selected catalogue reference', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE suppliers (id TEXT PRIMARY KEY);
      CREATE TABLE supplierCatalogueProducts (
        supplierId TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(supplierId, id)
      );
      INSERT INTO suppliers VALUES ('metro'), ('bullays');
      INSERT INTO supplierCatalogueProducts VALUES ('metro', 'pack-1'), ('bullays', 'pack-1');
    `)
    initializeRestaurantStoreSchema(db)
    const store = new RestaurantStore(
      (work) => work(db),
      () => ['metro', 'bullays']
    )
    const first = store.createProduct({ name: 'Farine du restaurant', unit: 'kg' })
    const second = store.createProduct({ name: 'Farine pour pizza', unit: 'kg' })
    const link = db.prepare(`
      INSERT INTO restaurantProductOffers
        (id, productId, supplierId, supplierProductId, kind, linkedAt, endedAt, offerWhenLinked)
      VALUES (?, ?, ?, 'pack-1', ?, '2026-11-20', ?, '{}')
    `)
    link.run('historical', second.id, 'metro', 'exact', '2026-11-21')
    link.run('alternative', second.id, 'metro', 'alternative', null)
    link.run('other-supplier', second.id, 'bullays', 'exact', null)
    expect(store.catalogueProductTarget('metro', 'pack-1')).toBeNull()

    link.run('exact', first.id, 'metro', 'exact', null)
    expect(store.catalogueProductTarget('metro', 'pack-1')).toBe(first.id)
    expect(store.catalogueProductTarget('bullays', 'pack-1')).toBe(second.id)

    db.exec(`
      DELETE FROM restaurantProductOffers WHERE id = 'alternative';
      DROP INDEX restaurantProductExactOffer;
    `)
    link.run('ambiguous', second.id, 'metro', 'exact', null)
    expect(store.catalogueProductTarget('metro', 'pack-1')).toBeNull()
  } finally {
    db.close()
  }
})

it('refuses an unavailable first confirmation and replays the exact previously accepted link', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restaurant-proposal-availability-'))
  try {
    const supplier = {
      id: 'halal-food-service',
      name: 'Halal Food Service',
      description: ''
    } as const
    const storage = new SupplierStorage(root, [supplier])
    const store = storage.restaurantStore
    const product = store.createProduct({ name: 'Farine de recette', unit: 'kg' })
    const account = 'compte-de-recette'
    storage.bindAccount(supplier.id, account)
    const { scanId } = storage.catalogueProducts.begin(supplier.id)
    const origin = 'https://catalogue.example.com'
    const products = ['manual', 'accepted'].map((id) => ({
      id,
      name: `Farine de recette ${id}`,
      sourceUrl: `${origin}/${id}`,
      availability: 'available' as const,
      packaging: '5 kg'
    }))
    storage.catalogueProducts.commitPage(supplier.id, scanId, { nextCursor: null, products })
    const link = {
      productId: product.id,
      supplierId: supplier.id,
      supplierProductId: 'manual',
      kind: 'alternative',
      quantityPerPack: 5
    } as const
    const manual = store.linkOffer(link).offers[0]!
    function proposal(supplierProductId: string) {
      const uid = `proposition-${supplierProductId}`
      const { revision } = store.productProposals.record({
        uid,
        botId: 'bot-produits',
        productId: product.id,
        newItem: true,
        candidates: [
          {
            supplierId: supplier.id,
            supplierProductId,
            kind: 'alternative',
            evidence: 'Colis documenté'
          }
        ]
      })
      return {
        ...link,
        supplierProductId,
        proposal: { profileId: 'restaurant-recette', uid, revision }
      }
    }
    const pending = proposal('manual')
    const accepted = proposal('accepted')
    const earlier = store
      .linkOffer(accepted)
      .offers.find((entry) => entry.supplierProductId === 'accepted')!
    const sources = storage.catalogueProducts.sourceStatus(supplier.id, account)
    sources.unavailable({ accountKey: account, sourceUrl: `${origin}/manual`, status: 410 })
    sources.unavailable({ accountKey: account, sourceUrl: `${origin}/accepted`, status: 404 })

    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare(`UPDATE supplierCatalogueProducts SET document=json_set(document, '$.availability', 'available')
        WHERE supplierId=? AND id='manual'`).run(supplier.id)
    } finally {
      db.close()
    }
    expect(() => store.linkOffer(pending)).toThrow('Cette référence est indisponible')
    expect(store.productProposals.review(pending.proposal.uid)?.candidates[0]?.decision).toBe(
      'pending'
    )
    expect(
      store.product(product.id)?.offers.find((entry) => entry.supplierProductId === 'manual')?.id
    ).toBe(manual.id)
    expect(
      store.linkOffer(accepted).offers.find((entry) => entry.supplierProductId === 'accepted')?.id
    ).toBe(earlier.id)
    expect(() => store.linkOffer({ ...accepted, quantityPerPack: 6 })).toThrow(
      'Cette proposition a changé'
    )
    expect(store.productProposals.review(accepted.proposal.uid)?.candidates[0]?.decision).toBe(
      'accepted'
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('compares with a newly activated supplier and excludes its retained catalogue once disabled', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restaurant-connector-'))
  try {
    const metro = { id: 'metro', name: 'METRO', description: '' } as const
    const supplier = {
      id: 'connector-0123456789abcde0',
      name: 'Épicerie de recette',
      description: ''
    } as const
    const storage = new SupplierStorage(root, [metro])
    const product = storage.restaurantStore.createProduct({ name: 'Lentilles vertes', unit: 'kg' })
    expect(storage.restaurantStore.product(product.id)?.candidates).toEqual([])
    storage.setSupplierIdentity(supplier)
    const { scanId } = storage.catalogueProducts.begin(supplier.id)
    storage.catalogueProducts.commitPage(supplier.id, scanId, {
      nextCursor: null,
      products: [{ id: 'lentilles-1', name: 'Lentilles vertes 5 kg', packaging: '5 kg' }]
    })
    expect(
      storage.restaurantStore
        .product(product.id)
        ?.candidates?.map(({ offer }) => [offer.supplierId, offer.id])
    ).toEqual([['connector-0123456789abcde0', 'lentilles-1']])
    const reopened = new SupplierStorage(root, [metro])
    expect(reopened.restaurantStore.product(product.id)?.candidates).toEqual([])
    const reactivated = new SupplierStorage(root, [metro, supplier])
    expect(reactivated.restaurantStore.product(product.id)?.candidates?.[0]?.offer.id).toBe(
      'lentilles-1'
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('attaches catalogue references with proven identity and keeps manual decisions and the default', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restaurant-verified-links-'))
  try {
    const [source, target] = [
      { id: 'connector-0123456789abcde0', name: 'Épicerie A', description: '' },
      { id: 'connector-0123456789abcde1', name: 'Épicerie B', description: '' }
    ] as const
    const storage = new SupplierStorage(root, [source, target])
    const store = storage.restaurantStore
    const gtin = '5449000214928'
    const single = {
      id: 'canette',
      name: 'Cola canette 33 cl',
      packaging: '33 cl',
      brand: 'Cola A',
      identity: { tradeItemGtin: gtin, containedUnits: 1 }
    }
    function save(id: PegolottiLiveSupplierId, products: SupplierCatalogueProduct[]): void {
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, { products, nextCursor: null })
    }
    save(source.id, [single])
    const product = store.createProduct({ name: 'Canette de cola', unit: 'l' })
    const primary = store.linkOffer({
      productId: product.id,
      supplierId: source.id,
      supplierProductId: single.id,
      kind: 'exact',
      quantityPerPack: 0.33
    }).defaultOfferLinkId
    expect(primary).toBeTruthy()
    const products = [
      { ...single, id: 'meme-canette' },
      {
        ...single,
        id: 'lot',
        name: 'Cola canette 6 x 33 cl',
        packaging: '6 x 33 cl',
        identity: { containedUnitGtin: gtin, containedUnits: 6 }
      },
      { ...single, id: 'autre-marque', brand: 'Cola B' },
      { ...single, id: 'simple-similarite', identity: undefined }
    ]
    save(target.id, products)
    const detail = store.product(product.id)!
    expect(detail.defaultOfferLinkId).toBe(primary)
    expect(
      detail.offers
        .filter(({ supplierId }) => supplierId === target.id)
        .map(({ supplierProductId, relationship, quantityPerPack, provenance }) => [
          supplierProductId,
          relationship,
          quantityPerPack,
          provenance
        ])
        .sort()
    ).toEqual([
      ['lot', 'autre_conditionnement', 1.98, 'catalogue'],
      ['meme-canette', 'identique', 0.33, 'catalogue']
    ])
    expect(detail.candidates?.some(({ offer }) => offer.id === 'simple-similarite')).toBe(true)
    const withdrawn = detail.offers.find(({ supplierProductId }) => supplierProductId === 'lot')!
    store.withdrawLink(product.id, withdrawn.id)
    save(target.id, products)
    const after = new SupplierStorage(root, [source, target]).restaurantStore.product(product.id)!
    expect(after.defaultOfferLinkId).toBe(primary)
    expect(after.offers.map(({ supplierProductId }) => supplierProductId).sort()).toEqual([
      'canette',
      'meme-canette'
    ])
    expect(after.history.map(({ id }) => id)).toEqual([withdrawn.id])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('removes only the refused article and supplier reference from automatic alternatives', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restaurant-refusals-'))
  try {
    const suppliers = [
      { id: 'bullays', name: 'Bullay’s', description: '' },
      { id: 'metro', name: 'METRO', description: '' }
    ] as const
    const storage = new SupplierStorage(root, suppliers)
    for (const { id } of suppliers) {
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, {
        nextCursor: null,
        products: [{ id: 'shared-27', name: 'Lentilles vertes', packaging: '5 kg' }]
      })
    }
    const store = storage.restaurantStore
    const first = store.createProduct({ name: 'Lentilles du restaurant', unit: 'kg' })
    const other = store.createProduct({ name: 'Lentilles du plat', unit: 'kg' })
    const offer = { supplierId: 'metro', supplierProductId: 'shared-27' } as const
    const candidate = { ...offer, kind: 'alternative', evidence: 'Catalogue initial' } as const
    const group = {
      uid: 'proposal-lentilles',
      botId: 'product-bot',
      productId: first.id,
      newItem: true
    }
    const { revision } = store.productProposals.record({ ...group, candidates: [candidate] })
    const scope = { profileId: 'recipe', uid: group.uid, revision, ...offer }
    expect(store.productProposals.pendingForProduct(first.id)).toEqual([])
    expect(store.productProposals.bindNativeVersion(group.uid, revision, 1)).toBe(true)
    expect(store.productProposals.pendingForProduct(first.id)).toEqual([group.uid])
    expect(store.productProposals.pendingForProduct(other.id)).toEqual([])
    expect(store.product(first.id)?.candidates?.map(({ offer }) => offer.supplierId)).toEqual([
      'bullays',
      'metro'
    ])

    store.productProposals.decide({ ...scope, decision: 'deferred' })
    expect(store.productProposals.pendingForProduct(first.id)).toEqual([group.uid])
    expect(store.product(first.id)?.candidates?.map(({ offer }) => offer.supplierId)).toEqual([
      'bullays',
      'metro'
    ])

    store.productProposals.decide({ ...scope, decision: 'rejected' })
    expect(store.productProposals.pendingForProduct(first.id)).toEqual([])
    expect(store.product(first.id)?.candidates?.map(({ offer }) => offer.supplierId)).toEqual([
      'bullays'
    ])
    expect(store.product(other.id)?.candidates?.map(({ offer }) => offer.supplierId)).toEqual([
      'bullays',
      'metro'
    ])
    store.productProposals.record({
      ...group,
      candidates: [{ ...candidate, evidence: 'Catalogue actualisé' }]
    })

    const reopened = new SupplierStorage(root, suppliers).restaurantStore
    expect(reopened.productProposals.review(group.uid)?.candidates[0]?.decision).toBe('rejected')
    expect(reopened.product(first.id)?.candidates?.map(({ offer }) => offer.supplierId)).toEqual([
      'bullays'
    ])
    expect(storage.catalogueProducts.product('metro', offer.supplierProductId)?.id).toBe(
      'shared-27'
    )
    expect(
      reopened
        .linkOffer({
          ...offer,
          productId: first.id,
          kind: 'alternative',
          quantityPerPack: 5
        })
        .offers.map(({ supplierId, supplierProductId }) => [supplierId, supplierProductId])
    ).toEqual([['metro', 'shared-27']])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('preserves confirmed relationships and requires a new pack quantity after a catalogue change', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restaurant-store-'))
  try {
    const suppliers = [
      { id: 'bullays', name: 'Bullay’s', description: '' },
      { id: 'halal-food-service', name: 'HFS', description: '' }
    ] as const
    const storage = new SupplierStorage(root, suppliers)
    const saveCatalogue = (
      id: PegolottiLiveSupplierId,
      product: SupplierCatalogueProduct
    ): void => {
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, { nextCursor: null, products: [product] })
    }
    saveCatalogue('bullays', { id: '14', name: 'Crème entière', packaging: '6 × 500 ml' })
    saveCatalogue('halal-food-service', {
      id: '14',
      name: 'Crème professionnelle',
      packaging: '10 L'
    })
    const store = storage.restaurantStore
    const cream = store.createProduct({ name: 'Crème restaurant', unit: 'l' })
    const another = store.createProduct({ name: 'Autre crème', unit: 'l' })
    const input = {
      productId: cream.id,
      supplierId: 'bullays',
      supplierProductId: '14',
      kind: 'exact',
      quantityPerPack: 3
    } as const
    const first = store.linkOffer(input).offers[0]!
    expect(store.linkOffer(input).offers.map((link) => link.id)).toEqual([first.id])
    expect(() => store.linkOffer({ ...input, productId: another.id })).toThrow(/déjà liée/)
    store.linkOffer({
      ...input,
      supplierId: 'halal-food-service',
      kind: 'alternative',
      quantityPerPack: null
    })

    const largerPack = {
      id: '14',
      name: 'Crème entière',
      packaging: '6 × 1 L',
      attributes: [{ name: 'Volume net', value: '1 L' }]
    }
    saveCatalogue('bullays', largerPack)
    const restarted = new SupplierStorage(root, suppliers).restaurantStore
    expect(restarted.listProducts('creme restaurant')).toEqual([
      { ...cream, hasSupplierReference: true }
    ])
    expect(restarted.product(cream.id)?.offers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          supplierId: 'bullays',
          kind: 'exact',
          packagingChanged: true,
          quantityPerPack: null
        }),
        expect.objectContaining({
          supplierId: 'halal-food-service',
          kind: 'alternative',
          quantityPerPack: null
        })
      ])
    )
    const verified = restarted.linkOffer({ ...input, quantityPerPack: 6 })
    expect(verified.history).toEqual([
      expect.objectContaining({ id: first.id, quantityPerPack: 3 })
    ])
    const confirmed = verified.offers.find((link) => link.supplierId === 'bullays')!
    expect(confirmed).toMatchObject({ packagingChanged: false, quantityPerPack: 6 })

    saveCatalogue('bullays', {
      ...largerPack,
      attributes: [{ name: 'Contenance', value: '1000 ml' }]
    })
    expect(restarted.product(cream.id)?.offers).toContainEqual(
      expect.objectContaining({ id: confirmed.id, packagingChanged: false, quantityPerPack: 6 })
    )

    saveCatalogue('bullays', {
      ...largerPack,
      attributes: [{ name: 'Contenance', value: '500 ml' }]
    })
    expect(restarted.product(cream.id)?.offers).toContainEqual(
      expect.objectContaining({ id: confirmed.id, packagingChanged: true, quantityPerPack: null })
    )

    saveCatalogue('bullays', { id: 'new', name: 'Produit sans rapport' })
    expect(restarted.product(cream.id)?.offers).toContainEqual(
      expect.objectContaining({
        id: confirmed.id,
        offer: null,
        offerWhenLinked: expect.objectContaining({ name: 'Crème entière', packaging: '6 × 1 L' })
      })
    )
    expect(
      restarted.withdrawLink(cream.id, confirmed.id).offers.map((link) => link.supplierId)
    ).toEqual(['halal-food-service'])
    expect(restarted.product(cream.id)?.history).toHaveLength(2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('builds Mon magasin from existing orders and invoices, attaching only supported catalogue links', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restaurant-purchase-import-'))
  const suppliers = (['bullays', 'halal-food-service', 'metro'] as const).map((id) => ({
    id,
    name: id,
    description: '',
    invoiceImport: id === 'halal-food-service' ? ('manual' as const) : ('portal' as const),
    orderSource: id === 'halal-food-service' ? ('portal' as const) : ('invoice' as const)
  }))
  try {
    const storage = new SupplierStorage(root, suppliers)
    const store = storage.restaurantStore
    const date = '2026-01-09'
    const fries = {
      name: 'BIG BENS Frites 6/6 2,5 kg',
      reference: 'FR9',
      quantity: 2,
      unitPriceCents: 400,
      totalCents: 800,
      taxBasis: 'HT'
    } as const
    const carrots = { ...fries, name: 'Carottes 1 kg', reference: 'CA1' }
    const delivery = { ...fries, name: 'FRAIS DE TRANSPORT (ventes)', reference: null }
    const legacy = new Database(join(root, 'suppliers.sqlite3'))
    try {
      legacy
        .prepare(`INSERT INTO restaurantProducts(id, name, searchName, unit, createdAt)
        VALUES ('legacy-delivery', ?, ?, 'piece', ?)`)
        .run(delivery.name, 'frais de transport (ventes)\u001flegacy-delivery', date)
    } finally {
      legacy.close()
    }
    const order = {
      id: 'order-1',
      reference: 'O1',
      orderedOn: date,
      status: 'Livré',
      totalCents: 2400,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: [fries, carrots, delivery]
    } as const
    expect(store.listProducts()).toEqual([])
    expect(store.product('legacy-delivery')).toBeNull()
    const orderRun = storage.beginRun('halal-food-service', 'portal-run', 'manual')!
    storage.completeRun(
      'halal-food-service',
      'portal-run',
      orderRun,
      {
        invoices: [],
        prices: [],
        orders: [{ ...order, lines: [...order.lines] }]
      },
      date
    )
    const first = store.listProducts()
    expect(first.map(({ name }) => name)).toEqual(['BIG BENS Frites 6/6', 'Carottes'])
    const fritesId = first[0]!.id
    expect(storage.snapshot().orders).toMatchObject([
      {
        id: 'order-1',
        lines: [
          {
            storeLink: {
              kind: 'article',
              productId: fritesId,
              productName: 'BIG BENS Frites 6/6'
            }
          },
          { storeLink: { kind: 'article', productName: 'Carottes' } },
          { storeLink: { kind: 'non-merchandise' } }
        ]
      }
    ])
    expect(store.product(fritesId)).toMatchObject({
      purchasedFrom: ['halal-food-service'],
      offers: []
    })

    const gtin = [{ name: 'GTIN', value: '3017620422003' }]
    const catalogues: [PegolottiLiveSupplierId, SupplierCatalogueProduct[]][] = [
      [
        'halal-food-service',
        [
          {
            id: 'hfs-6',
            name: fries.name,
            reference: 'FR9',
            category: 'Frites & apéritifs',
            packaging: '2500 g',
            attributes: gtin
          }
        ]
      ],
      [
        'metro',
        [
          {
            id: 'metro-6',
            name: 'Frites 6/6 2500 g',
            reference: 'M9',
            packaging: '2500 g',
            attributes: gtin
          },
          { id: 'metro-alt-9', name: 'Extra Frites 9/9 2500 g', reference: 'MN9' },
          { id: 'metro-alt-6', name: 'Frites fines croustillantes 6/6 2500 g', reference: 'MN6' },
          { id: 'metro-unrelated', name: 'Bens escalopes 2500 g', reference: 'BE' }
        ]
      ],
      [
        'bullays',
        [{ id: 'bullays-7', name: 'Frites 7 mm 2,5 kg', reference: 'B7', packaging: '2,5 kg' }]
      ]
    ]
    for (const [supplierId, products] of catalogues) {
      const { scanId } = storage.catalogueProducts.begin(supplierId)
      storage.catalogueProducts.commitPage(supplierId, scanId, {
        nextCursor: null,
        products
      })
    }
    const review = store.productReview
    const suppliersWithAccess = ['halal-food-service', 'metro'] as const
    expect(review.delivery('product-bot', ['metro'])).toBeNull()
    const pending = review.delivery('product-bot', suppliersWithAccess)
    expect(pending).not.toBeNull()
    const receipt = { sessionId: 'chat', clientMessageId: 'message', fingerprint: 'prompt' }
    review.dispatched(pending!, receipt)
    const recovered = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(recovered.delivery('product-bot', suppliersWithAccess)?.receipt).toEqual(receipt)
    expect(recovered.acknowledge(pending!)).toBe(false)
    for (const article of first) {
      const delivery = recovered.delivery('product-bot', suppliersWithAccess)!
      recovered.recordArticleRead('product-bot', suppliersWithAccess, delivery.article.id)
      for (const supplier of suppliersWithAccess) {
        recovered.recordSupplierSearch('product-bot', suppliersWithAccess, {
          supplierId: supplier,
          query: 'lentilles',
          offset: 0,
          limit: 20,
          returned: 0,
          total: 0,
          status: 'complete'
        })
      }
      recovered.completeArticle('product-bot', suppliersWithAccess, {
        articleId: delivery.article.id,
        revision: delivery.revision,
        outcome: 'no-match',
        summary: `Les références de ${article.name} ont été examinées.`,
        examinedSuppliers: [...suppliersWithAccess]
      })
      expect(recovered.acknowledge(delivery)).toBe(true)
    }
    const sameMetroCatalogue = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', sameMetroCatalogue.scanId, {
      nextCursor: null,
      products: catalogues.find(([supplier]) => supplier === 'metro')![1]
    })
    expect(
      new SupplierStorage(root, suppliers).restaurantStore.productReview.delivery(
        'product-bot',
        suppliersWithAccess
      )
    ).toBeNull()
    expect(store.product(fritesId)?.offers).toContainEqual(
      expect.objectContaining({ supplierProductId: 'metro-6', provenance: 'catalogue' })
    )
    expect(
      store
        .product(fritesId)
        ?.candidates?.filter(({ offer }) => offer.supplierId === 'metro')
        .map(({ offer, reason }) => [offer.id, reason])
    ).toEqual([
      ['metro-alt-6', 'similar-name'],
      ['metro-alt-9', 'similar-name']
    ])
    storage.importManualInvoices('metro', [
      { fileName: 'metro.pdf', pdf: Buffer.from('%PDF-1.4\n%%EOF\n') }
    ])
    const [invoiceId] = storage.pendingInvoiceIds('metro', 1)
    storage.saveInvoiceAnalysis('metro', invoiceId!, {
      documentType: 'invoice',
      status: 'complete',
      number: 'F1',
      issuedOn: date,
      totalHtCents: 800,
      totalTtcCents: null,
      lines: [
        { ...fries, name: 'Frites 6/6 2500 g', reference: 'M9', gtin: '03017620422003', page: 1 }
      ]
    })
    expect(review.delivery('product-bot', suppliersWithAccess)?.revision).not.toBe(
      pending?.revision
    )

    const details = store.product(fritesId)!
    expect(store.listProducts().map(({ id }) => id)).toEqual(first.map(({ id }) => id))
    expect(details.purchasedFrom).toEqual(['halal-food-service', 'metro'])
    expect(details.offers).toHaveLength(2)
    expect(details.offers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          supplierProductId: 'hfs-6',
          provenance: 'purchase',
          kind: 'exact',
          quantityPerPack: 2.5
        }),
        expect.objectContaining({
          supplierProductId: 'metro-6',
          provenance: 'catalogue',
          kind: 'exact',
          quantityPerPack: 2.5
        })
      ])
    )
    expect(details.candidates?.map(({ offer }) => offer.id)).toEqual([
      'bullays-7',
      'metro-alt-6',
      'metro-alt-9'
    ])
    expect(store.purchaseStatistics('all').products.map(({ product }) => product.id)).toEqual([
      fritesId,
      first[1]!.id
    ])
    const history = store.purchaseStatistics('all', fritesId).products
    expect(history).toHaveLength(1)
    expect(history[0]?.evidence.flatMap(({ lines }) => lines ?? [])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          supplierId: 'metro',
          source: 'order',
          documentId: `invoice-${invoiceId}`,
          documentDate: '2026-01-09',
          orderedQuantity: 2,
          storeQuantity: 5,
          unitPriceMicros: 4_000_000,
          taxBasis: 'HT'
        }),
        expect.objectContaining({
          supplierId: 'halal-food-service',
          source: 'order',
          documentId: 'order-1',
          reference: 'FR9'
        })
      ])
    )
    const metroHistory = store.purchaseStatistics('all', fritesId, new Set(['metro']))
    expect(metroHistory.purchases).toBe(1)
    expect(metroHistory.products[0]?.quantity).toBe(5)
    expect(
      metroHistory.products[0]?.evidence.flatMap(
        ({ lines }) => lines?.map(({ supplierId }) => supplierId) ?? []
      )
    ).toEqual(['metro'])

    const metro = details.offers.find(({ supplierId }) => supplierId === 'metro')!
    store.withdrawLink(fritesId, metro.id)
    const reopened = new SupplierStorage(root, suppliers).restaurantStore
    expect(
      reopened.product(fritesId)?.offers.map(({ supplierProductId }) => supplierProductId)
    ).toEqual(['hfs-6'])
    expect(reopened.listProducts()).toEqual(
      first.map((product) =>
        product.id === fritesId ? { ...product, hasSupplierReference: true } : product
      )
    )
    const carrotsId = first[1]!.id
    const oldProfile = new Database(join(root, 'suppliers.sqlite3'))
    try {
      oldProfile
        .prepare('UPDATE restaurantProducts SET name = ?, searchName = ? WHERE id = ?')
        .run('Carottes 1 kg', `carottes 1 kg\u001f${carrotsId}`, carrotsId)
      oldProfile.exec('ALTER TABLE restaurantProducts DROP COLUMN nameOrigin')
    } finally {
      oldProfile.close()
    }
    const migrated = new SupplierStorage(root, suppliers).restaurantStore
    expect(migrated.product(carrotsId)?.product).toMatchObject({ id: carrotsId, name: 'Carottes' })
    const renamed = migrated.renameProduct(fritesId, 'BIG BENS Frites 6/6 2,5 kg')
    expect(renamed).toMatchObject({ id: fritesId, name: 'BIG BENS Frites 6/6 2,5 kg', unit: 'kg' })
    expect(() => migrated.renameProduct(fritesId, 'Carottes')).toThrow('porte déjà ce nom')
    migrated.invalidatePurchases()
    expect(migrated.product(fritesId)).toMatchObject({
      product: { id: fritesId, name: 'BIG BENS Frites 6/6 2,5 kg' },
      offers: [{ supplierProductId: 'hfs-6', quantityPerPack: 2.5 }]
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
