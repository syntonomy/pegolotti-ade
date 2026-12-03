import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PegolottiBasketInput } from '../../shared/pegolotti-basket'
import { pegolottiBasketCalculation } from './basket-calculation'
import {
  planPegolottiBasketFromCurrentEvidence,
  type DispatchCommercialResolver
} from './gpt-basket-current'
import { dispatchCatalogueProducts } from './gpt-dispatch-offers'
import { PegolottiService } from './index'
import { compareCurrentStoreOffers } from './store-offer-comparisons'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'

const day = '2026-11-20'
const when = new Date(`${day}T12:00:00Z`)
const supplierRows = [
  { id: 'bullays', label: 'Référence moins chère', price: 150 },
  { id: 'metro', label: 'Variante retenue', price: 200 }
] as const

it('confirms one compared reference with quantity in the same draft and fences a concurrent edit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-basket-selection-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(when)
  let stock = 4
  let metroDelivery: string | null = day
  let delay: (() => Promise<void>) | undefined
  const adapters: SupplierAdapter[] = supplierRows.map(({ id, label }) => ({
    id,
    name: label,
    description: '',
    verifyAccount: async () => `fixture-${id}`,
    readDispatchOffer: async (_account, product) => {
      await delay?.()
      return {
        product: { ...product, observedAt: when.toISOString() },
        availableOn: day,
        deliveryOn: id === 'metro' ? metroDelivery : day,
        validThrough: day,
        vatRate: 10,
        stockPacks: stock
      }
    },
    cart: {
      read: async () => ({ supplierId: id, lines: [] }),
      change: async () => {
        throw new Error('Confirmation of a need must never call the cart.')
      }
    }
  }))
  const service = new PegolottiService(directory, adapters)
  const store = service.restaurantStore
  const planning = pegolottiBasketCalculation(service)
  const authority = { isCurrent: () => true }
  const profileId = 'restaurant-selection'
  try {
    const storage = new SupplierStorage(directory, adapters)
    const product = await store.createProduct({ name: 'Farine', unit: 'kg' })
    const otherProduct = await store.createProduct({ name: 'Autre besoin', unit: 'piece' })
    const retainedNeed = { productId: otherProduct.id, quantity: 3, maximumQuantity: 3 }
    const original: PegolottiBasketInput = { needs: [retainedNeed], terms: [] }
    await service.basketDraft.save(original)
    for (const { id, label, price } of supplierRows) {
      const item: SupplierCatalogueProduct = {
        id: label,
        name: label,
        reference: id === 'metro' ? 'METRO-20' : 'BULL-15',
        amountCents: price,
        packaging: '2,5 kg',
        taxBasis: 'HT',
        variant: 'Fin',
        availability: 'available'
      }
      storage.bindAccount(id, `fixture-${id}`)
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, { products: [item], nextCursor: null })
      await store.linkOffer({
        productId: product.id,
        supplierId: id,
        supplierProductId: item.id,
        kind: 'exact',
        quantityPerPack: 2.5
      })
    }
    const compare = () =>
      compareCurrentStoreOffers(product.id, store, service.commerce, authority.isCurrent)
    const initial = await planning.readSavedDraft(authority)
    const chosen = (await compare()).rows.find(
      ({ supplierId }) => supplierId === 'metro'
    )?.selection
    if (!chosen) {
      throw new Error('La référence de recette doit disposer d’une preuve du jour.')
    }
    expect(await planning.readSavedDraft(authority)).toEqual(initial)
    const selected = {
      productId: product.id,
      quantity: 5,
      maximumQuantity: 5,
      requiredReference: chosen.reference
    }
    const request = {
      profileId,
      expectedRevision: initial.revision,
      referenceSelection: { ...chosen, profileId },
      needs: [selected, { ...retainedNeed, quantity: 99, maximumQuantity: 99 }]
    }
    await expect(
      planning.saveDraft({ ...request, referenceSelection: undefined }, authority)
    ).rejects.toThrow()
    stock = 2
    await expect(planning.saveDraft(request, authority)).rejects.toThrow('Relance la comparaison')
    expect(await planning.readSavedDraft(authority)).toEqual(initial)
    stock = 4

    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<void>()
    delay = () => {
      started.resolve()
      return response.promise
    }
    const waiting = planning.saveDraft(request, authority)
    await started.promise
    const changedNeed = { ...retainedNeed, quantity: 4, maximumQuantity: 4 }
    const revised = await planning.saveDraft(
      { profileId, expectedRevision: initial.revision, needs: [changedNeed] },
      authority
    )
    response.resolve()
    await expect(waiting).rejects.toThrow('Relis le brouillon enregistré')
    expect(await planning.readSavedDraft(authority)).toEqual(revised)
    delay = undefined

    const accepted = await planning.saveDraft(
      { ...request, expectedRevision: revised.revision },
      authority
    )
    expect(accepted.draft.needs).toEqual([changedNeed, selected])
    expect(await dispatchCatalogueProducts(accepted.draft, store)).toMatchObject([
      { supplierId: 'metro', id: 'Variante retenue', variant: 'Fin' }
    ])
    const confirmedOnly = { ...accepted.draft, needs: [selected] }
    const offers = await service.commerce.readDispatchOffers(
      'metro',
      await dispatchCatalogueProducts(confirmedOnly, store),
      authority.isCurrent
    )
    let capturedLock: string | undefined
    let available: string[] = []
    await planPegolottiBasketFromCurrentEvidence(
      confirmedOnly,
      store,
      {
        commercial(data) {
          capturedLock = data.scenario.items[0]?.lockedOffer
          available = data.scenario.offers.map(({ supplierId }) => supplierId)
          return { data, settings: {}, blockers: ['Recette de la photographie du dispatch'] }
        },
        offers
      },
      when
    )
    expect(capturedLock).toMatch(/^offer:/u)
    expect(available).toEqual(['metro'])
    const unrestrictedNeed = { ...selected, requiredReference: undefined }
    const unrestricted = await planning.saveDraft(
      {
        profileId,
        expectedRevision: accepted.revision,
        needs: [changedNeed, unrestrictedNeed],
        releasedReferences: [product.id]
      },
      authority
    )
    const current = { ...unrestricted.draft, needs: [unrestrictedNeed] }
    const commercial: DispatchCommercialResolver = (data) => ({
      data,
      settings: {},
      blockers: ['Conditions de recette non renseignées']
    })
    const currentOffers = await dispatchCatalogueProducts(current, store)
    const bullays = await service.commerce.readDispatchOffers(
      'bullays',
      currentOffers.filter(({ supplierId }) => supplierId === 'bullays'),
      authority.isCurrent
    )
    const withoutDelivery = [{ ...bullays[0]!, deliveryOn: null }, ...offers]
    const blocked = await planPegolottiBasketFromCurrentEvidence(
      current,
      store,
      { commercial, offers: withoutDelivery },
      when
    )
    expect(blocked).toMatchObject({
      status: 'incomplete',
      engine: {
        offerEvidence: [
          {
            productId: product.id,
            references: expect.arrayContaining([
              expect.objectContaining({
                supplierId: 'bullays',
                supplierProductId: 'Référence moins chère',
                reference: 'BULL-15',
                variant: 'Fin',
                blocker: expect.any(String)
              }),
              expect.objectContaining({
                supplierId: 'metro',
                reference: 'METRO-20',
                quote: { amountCents: 200, taxBasis: 'HT', packQuantity: 2.5, unit: 'kg' }
              })
            ])
          }
        ]
      }
    })
    const dispatchSelection = blocked.engine?.offerEvidence?.[0]?.references.find(
      ({ supplierId }) => supplierId === 'metro'
    )?.selection
    if (!dispatchSelection) {
      throw new Error('La référence METRO doit rester sélectionnable pour le dispatch.')
    }
    expect(
      blocked.engine?.offerEvidence?.[0]?.references.find(
        ({ supplierId }) => supplierId === 'bullays'
      )
    ).not.toHaveProperty('selection')
    const strict = {
      ...request,
      expectedRevision: unrestricted.revision,
      referenceSelection: {
        ...dispatchSelection,
        profileId,
        dispatchRevision: unrestricted.revision
      }
    }
    await expect(
      planning.saveDraft(
        {
          ...strict,
          referenceSelection: { ...strict.referenceSelection, dispatchRevision: accepted.revision }
        },
        authority
      )
    ).rejects.toThrow('Choisis de nouveau la référence')
    metroDelivery = null
    const withoutMetroDelivery = (await compare()).rows.find(
      ({ supplierId }) => supplierId === 'metro'
    )?.selection
    if (!withoutMetroDelivery) {
      throw new Error(
        'Le Comparateur doit continuer à proposer une référence sans date de réception.'
      )
    }
    await expect(
      planning.saveDraft(
        {
          ...strict,
          referenceSelection: {
            ...withoutMetroDelivery,
            profileId,
            dispatchRevision: unrestricted.revision
          }
        },
        authority
      )
    ).rejects.toThrow('Relance la comparaison')
    expect(await planning.readSavedDraft(authority)).toEqual(unrestricted)
    metroDelivery = day
    const confirmed = await planning.saveDraft(strict, authority)
    expect(confirmed.draft.needs).toEqual([changedNeed, selected])
    const scoped = await planPegolottiBasketFromCurrentEvidence(
      { ...confirmed.draft, needs: [selected] },
      store,
      { commercial, offers: withoutDelivery },
      when
    )
    expect(scoped.engine?.offerEvidence).toBeUndefined()
    expect(scoped.engine?.referenceScope).toMatchObject([
      {
        productId: product.id,
        productName: 'Farine',
        reference: chosen.reference
      }
    ])
  } finally {
    service.stop()
    vi.useRealTimers()
    await rm(directory, { recursive: true, force: true })
  }
})
