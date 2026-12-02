import { expect, it } from 'vitest'
import type { PegolottiDiscoveryEvidence } from '../../shared/pegolotti-supplier-discovery'
import Database from '../sqlite/sync-database'
import { initializeRestaurantStoreSchema, RestaurantStore } from './restaurant-store'
import { initializeSupplierDiscovery, SupplierDiscovery } from './supplier-discovery'
import { initializeSupplierInvoiceAnalysisSchema } from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'

function withStore(test: (store: RestaurantStore, discovery: SupplierDiscovery) => void): void {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    initializeSupplierDiscovery(db)
    const store = new RestaurantStore(
      (work) => work(db),
      () => []
    )
    test(store, new SupplierDiscovery((work) => work(db), store))
  } finally {
    db.close()
  }
}

const offer = {
  supplierName: 'Fournitures de cuisine',
  name: 'Farine à pizza 5 kg',
  reference: 'PZ5',
  sourceUrl: 'https://catalogue.example.com/farine?utm_source=ref#details',
  packaging: 'Sac de 5 kg',
  price: { amountCents: 810, currency: 'EUR', taxBasis: 'HT' },
  evidence: 'Farine à pizza, sac de 5 kg, 8,10 € HT.'
} satisfies PegolottiDiscoveryEvidence

it('conserve une offre par article et source et signale un changement du prix relevé', () => {
  withStore((store, discovery) => {
    const { id } = store.createProduct({ name: 'Farine', unit: 'kg' })
    const original = discovery.record(id, offer).offer
    expect(discovery.inbox().unreadCount).toBe(1)
    expect(discovery.markRead(id, original.id)).toBe(true)
    const repeat = discovery.record(id, {
      ...offer,
      sourceUrl: 'https://catalogue.example.com/farine?fbclid=tracking'
    })
    expect(repeat).toMatchObject({ newOffer: false, offer: { id: original.id } })
    expect(discovery.inbox()).toMatchObject({ unreadCount: 0, products: [{ offerCount: 1 }] })
    expect(discovery.decide(id, original.id, 'accepted')).toBe(true)
    discovery.record(id, { ...offer, price: { ...offer.price, amountCents: 905 } })
    expect(discovery.offers(id)).toMatchObject([
      {
        id: original.id,
        sourceUrl: 'https://catalogue.example.com/farine',
        price: { amountCents: 905 },
        readAt: null,
        decision: 'accepted'
      }
    ])
    expect(discovery.inbox().unreadCount).toBe(1)
    expect(store.product(id)?.offers).toEqual([])
  })
})

it('isole les décisions par article et refuse les URL privées', () => {
  withStore((store, discovery) => {
    const first = store.createProduct({ name: 'Farine', unit: 'kg' })
    const second = store.createProduct({ name: 'Mélange à pizza', unit: 'kg' })
    const { offer: firstOffer } = discovery.record(first.id, offer)
    discovery.record(second.id, offer)
    expect(discovery.decide(second.id, firstOffer.id, 'rejected')).toBe(false)
    expect(discovery.markRead(second.id, firstOffer.id)).toBe(false)
    expect(() =>
      discovery.record(second.id, { ...offer, sourceUrl: 'https://127.0.0.1/offre' })
    ).toThrow('Utilise l’adresse HTTPS publique de la fiche fournisseur.')
    expect(discovery.inbox()).toMatchObject({
      unreadCount: 2,
      products: [
        { offerCount: 1, unreadCount: 1 },
        { offerCount: 1, unreadCount: 1 }
      ]
    })
    expect(discovery.offers(first.id)[0]?.decision).toBe('pending')
  })
})

it('ne montre dans la boîte que les articles suivis ou ayant déjà reçu une offre', () => {
  withStore((store, discovery) => {
    const watched = store.createProduct({ name: 'Farine', unit: 'kg' })
    const unrelated = store.createProduct({ name: 'Sucre', unit: 'kg' })
    discovery.savePreference(watched.id, false, 'Sac de 5 kg')
    expect(discovery.inbox()).toEqual({ unreadCount: 0, products: [] })
    expect(discovery.product(unrelated.id)).toMatchObject({ enabled: false, offerCount: 0 })

    discovery.savePreference(watched.id, true)
    expect(discovery.hasWatch()).toBe(true)
    expect(discovery.watchedProducts()).toMatchObject([
      { productId: watched.id, enabled: true, notes: 'Sac de 5 kg', offerCount: 0 }
    ])
    discovery.record(watched.id, offer, true)
    discovery.savePreference(watched.id, false)
    expect(discovery.hasWatch()).toBe(false)
    expect(discovery.watchedProducts()).toEqual([])
    expect(discovery.inbox()).toMatchObject({
      unreadCount: 1,
      products: [{ productId: watched.id, enabled: false, offerCount: 1 }]
    })
    expect(() => discovery.record(watched.id, offer, true)).toThrow(
      'La veille de cet article est désactivée.'
    )
  })
})

it('ne notifie pas une référence refusée déjà vue aux mêmes conditions ou un ancien prix revenu', () => {
  withStore((store, discovery) => {
    const { id } = store.createProduct({ name: 'Farine', unit: 'kg' })
    const original = discovery.record(id, offer).offer
    discovery.decide(id, original.id, 'rejected')

    expect(
      discovery.record(id, {
        ...offer,
        name: 'Farine de pizza',
        sourceUrl: 'https://catalogue.example.com/epicerie/pz5?srsltid=tracking',
        packaging: 'Sac de 5kg'
      })
    ).toMatchObject({
      newOffer: false,
      newTerms: false,
      offer: { id: original.id, decision: 'rejected' }
    })
    expect(discovery.inbox().unreadCount).toBe(0)
    expect(
      discovery.record(id, { ...offer, price: { ...offer.price, amountCents: 905 } })
    ).toMatchObject({
      newOffer: false,
      newTerms: true,
      offer: { id: original.id, readAt: null, decision: 'rejected' }
    })
    discovery.markRead(id, original.id)
    expect(discovery.record(id, offer)).toMatchObject({ newOffer: false, newTerms: false })
    expect(discovery.inbox()).toMatchObject({ unreadCount: 0, products: [{ offerCount: 1 }] })
  })
})
