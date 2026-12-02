// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { PEGOLOTTI_NAVIGATION_REQUEST } from '@/app-shell/pegolotti-navigation-intent'
import { calculatePegolottiDemoBasket } from '../../../../main/pegolotti/pegolotti-demo-basket'
import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import type {
  PegolottiBasketInput,
  PegolottiBasketResult
} from '../../../../shared/pegolotti-basket'
import type {
  PegolottiBasketCartApplication,
  PegolottiBasketCartConfirmation,
  PegolottiBasketCartReview,
  PegolottiBasketCartReviewRequest
} from '../../../../shared/pegolotti-basket-carts'
import {
  pegolottiBasketDraftSaveSchema,
  type PegolottiBasketDraftSave,
  type PegolottiBasketDraftScope
} from '../../../../shared/pegolotti-basket-draft-edit'
import { PEGOLOTTI_DEMO_PRODUCTS } from '../../../../shared/pegolotti-demo-basket'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreProduct,
  PegolottiStoreProductDetails
} from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiRestaurantStore } from './PegolottiRestaurantStore'
import { PegolottiBasketPlanner } from './PegolottiBasketPlanner'

const profileId = 'restaurant-de-recette'
const planId = '0d9581d2-1db0-497b-bcf4-be252135a096'
const confirmationId = '96afabd7-ac05-4e4d-9e5b-ae95185d8512'
const [fries, oil, trays] = PEGOLOTTI_DEMO_PRODUCTS
const lemon: PegolottiStoreProduct = {
  id: '11111111-1111-4111-8111-000000000004',
  name: 'Citron',
  unit: 'piece',
  createdAt: '2026-01-01T00:00:00.000Z'
}
const products = [...PEGOLOTTI_DEMO_PRODUCTS, lemon]
const oilReference = {
  linkId: '50f40dd7-12a8-43cf-9b8e-b729cd406ec1',
  supplierId: 'halal-food-service',
  supplierProductId: 'DEMO-2-2',
  offerName: 'Huile de tournesol · 5 l',
  unit: 'l',
  quantityPerPack: 5,
  variant: null
} as const
const oilNeed = {
  productId: oil.id,
  quantity: 5,
  maximumQuantity: 5,
  acceptAlternatives: false,
  requiredReference: oilReference
}
const friesLinks = (
  [
    ['bullays', 'FRITES-2500', 2.5],
    ['metro', 'FRITES-5000', 5]
  ] as const
).map(([supplierId, supplierProductId, quantityPerPack], index): PegolottiStoreOfferLink => {
  const offer = {
    supplierId,
    id: supplierProductId,
    name: `Frites ${quantityPerPack} kg`,
    observedAt: '2026-01-01T00:00:00.000Z'
  }
  return {
    id: `50f40dd7-12a8-43cf-9b8e-b729cd406ec${index + 2}`,
    kind: 'exact',
    supplierId,
    supplierProductId,
    quantityPerPack,
    linkedAt: offer.observedAt,
    endedAt: null,
    provenance: 'manual',
    packagingChanged: false,
    offer,
    offerWhenLinked: offer
  }
})
const original = useAppStore.getState()

afterEach(() => {
  cleanup()
  useAppStore.setState({
    activeOrcaProfileId: original.activeOrcaProfileId,
    orcaProfileSwitching: original.orcaProfileSwitching
  })
  vi.unstubAllGlobals()
})

it('opens the article before its data is ready and retries in the same dialog', async () => {
  const firstAttempt = Promise.withResolvers<PegolottiStoreProductDetails>()
  const api = {
    basketDraft: async () => ({ needs: [], terms: [], revision: 'a'.repeat(64) }),
    onSupplierChange: () => () => {},
    restaurantStore: {
      listProducts: async () => [lemon],
      product: vi
        .fn<() => Promise<PegolottiStoreProductDetails>>()
        .mockReturnValueOnce(firstAttempt.promise)
        .mockResolvedValue({ product: lemon, offers: [], history: [] })
    }
  }
  vi.stubGlobal('api', { pegolotti: api })
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  render(
    <PegolottiRestaurantStore
      api={api as unknown as React.ComponentProps<typeof PegolottiRestaurantStore>['api']}
      onOpenChat={() => {}}
    />
  )

  const trigger = await screen.findByRole('button', { name: 'Citron' })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Citron' })
  firstAttempt.reject(new Error('Article momentanément indisponible'))
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Réessayer' }))
  await within(dialog).findByRole('tab', { name: 'Références' })
  fireEvent.click(dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!)
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

it('saves quantities from the store in the existing draft and confirms the three fictitious carts', async () => {
  let revision = 'a'.repeat(64)
  let savedDraft: PegolottiBasketInput = {
    needs: [
      { productId: fries.id, quantity: 2.5, maximumQuantity: 6, acceptAlternatives: true },
      oilNeed,
      { productId: lemon.id, quantity: 1, maximumQuantity: 1, acceptAlternatives: false }
    ],
    terms: []
  }
  let quote: Extract<PegolottiBasketResult, { suppliers: unknown }> | undefined
  const basketDraft = vi.fn(async () => ({ ...structuredClone(savedDraft), revision }))
  const saveBasketDraft = vi.fn(async (input: PegolottiBasketDraftSave) => {
    const { needs, expectedRevision } = pegolottiBasketDraftSaveSchema.parse(input)
    if (input.profileId !== profileId || expectedRevision !== revision) {
      throw new Error('Brouillon de recette périmé')
    }
    savedDraft = { ...savedDraft, needs }
    revision = 'b'.repeat(64)
    return { revision, draft: structuredClone(savedDraft) }
  })
  const calculateBasket = vi.fn(
    async (draft: PegolottiBasketInput, scope: PegolottiBasketDraftScope) => {
      if (scope.profileId !== profileId || scope.expectedRevision !== revision) {
        throw new Error('Révision de calcul périmée')
      }
      const result = calculatePegolottiDemoBasket(draft.needs)
      if (!('suppliers' in result)) {
        return result
      }
      quote = { ...result, cartPlanId: planId }
      return quote
    }
  )
  const previewBasketCarts = vi.fn(
    async (scope: PegolottiBasketCartReviewRequest): Promise<PegolottiBasketCartReview> => {
      if (scope.profileId !== profileId || !quote || scope.planId !== quote.cartPlanId) {
        throw new Error('Panier de recette non calculé')
      }
      const { lines, suppliers } = quote
      return {
        confirmation: { id: confirmationId, expiresAt: Date.now() + 60_000 },
        suppliers: suppliers.map(({ supplierId }) => ({
          supplierId,
          supplierName: pegolottiSupplierName(supplierId),
          existing: { supplierId, lines: [] },
          targets: lines
            .filter((line) => line.supplierId === supplierId)
            .map(({ supplierProductId, productName, packs }) => ({
              supplierProductId,
              name: productName,
              currentPacks: 0,
              plannedPacks: packs
            }))
        }))
      }
    }
  )
  const applyBasketCarts = vi.fn(
    async (_scope: PegolottiBasketCartConfirmation): Promise<PegolottiBasketCartApplication> => ({
      status: 'completed',
      confirmed: (quote?.lines ?? []).map(({ supplierId, supplierProductId, packs }) => ({
        supplierId,
        supplierProductId,
        packs
      }))
    })
  )
  const api = {
    basketDraft,
    saveBasketDraft,
    calculateBasket,
    previewBasketCarts,
    applyBasketCarts,
    onSupplierChange: () => () => {},
    restaurantStore: {
      listProducts: async () => products,
      product: async (productId: string) => {
        const product = products.find(({ id }) => id === productId)
        return product
          ? { product, offers: product.id === fries.id ? friesLinks : [], history: [] }
          : null
      }
    }
  }
  vi.stubGlobal('api', { pegolotti: api })
  useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
  render(
    <PegolottiRestaurantStore
      api={api as unknown as React.ComponentProps<typeof PegolottiRestaurantStore>['api']}
      onOpenChat={() => {}}
    />
  )

  const articles = within(await screen.findByRole('list', { name: 'Articles du magasin' }))
  const shoppingList = within(screen.getByRole('complementary', { name: 'Préparation' }))
  const friesLabel = { name: `Modifier le besoin pour ${fries.name}` }
  fireEvent.click(await articles.findByRole('button', friesLabel))
  const friesNeed = within(await screen.findByRole('dialog', { name: `Besoin pour ${fries.name}` }))
  fireEvent.click(await friesNeed.findByRole('radio', { name: /Colis de 2,5 kg/u }))
  fireEvent.click(friesNeed.getByRole('button', { name: '2', exact: true }))
  fireEvent.click(friesNeed.getByRole('button', { name: 'Enregistrer le besoin' }))
  await waitFor(() =>
    expect(shoppingList.getByRole('button', friesLabel).textContent).toContain('5 kg')
  )
  fireEvent.click(articles.getByRole('button', { name: fries.name, exact: true }))
  const article = await screen.findByRole('dialog', { name: fries.name })
  expect((await within(article).findByRole('button', friesLabel)).textContent).toContain('5 kg')
  fireEvent.click(article.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!)
  fireEvent.click(shoppingList.getByRole('button', { name: 'Retirer Citron de la préparation' }))
  fireEvent.click(articles.getByRole('button', { name: `Ajouter ${trays.name}` }))
  const trayNeed = within(await screen.findByRole('dialog', { name: `Besoin pour ${trays.name}` }))
  const trayQuantity = await trayNeed.findByRole('textbox', { name: 'Quantité' })
  fireEvent.change(trayQuantity, {
    target: { value: '100' }
  })
  fireEvent.click(trayNeed.getByRole('button', { name: 'Enregistrer le besoin' }))
  expect(calculateBasket).not.toHaveBeenCalled()

  const expectedNeeds = [
    {
      productId: fries.id,
      quantity: 5,
      maximumQuantity: 6,
      packQuantity: 2.5,
      acceptAlternatives: true
    },
    oilNeed,
    expect.objectContaining({ productId: trays.id, quantity: 100, maximumQuantity: 100 })
  ]
  await waitFor(() => expect(savedDraft.needs).toEqual(expect.arrayContaining(expectedNeeds)))
  expect(savedDraft.needs).toHaveLength(3)
  const navigate = vi.fn((event: Event) => event.preventDefault())
  window.addEventListener(PEGOLOTTI_NAVIGATION_REQUEST, navigate, { once: true })
  try {
    fireEvent.click(shoppingList.getByRole('button', { name: 'Préparer une commande' }))
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: { destination: 'preparation' }
        })
      )
    )
  } finally {
    window.removeEventListener(PEGOLOTTI_NAVIGATION_REQUEST, navigate)
  }
  cleanup()
  render(<PegolottiBasketPlanner profileId={profileId} />)
  const preparation = within(await screen.findByRole('main'))
  const calculate = await preparation.findByRole<HTMLButtonElement>('button', {
    name: 'Calculer mes paniers'
  })
  expect(calculate.disabled).toBe(false)
  fireEvent.submit(calculate.closest('form')!)
  await waitFor(() =>
    expect(calculateBasket).toHaveBeenCalledWith(
      { needs: expect.arrayContaining(expectedNeeds), terms: [] },
      { profileId, expectedRevision: 'b'.repeat(64) }
    )
  )
  await waitFor(() => {
    expect(quote?.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ supplierId: 'bullays', supplierProductId: 'DEMO-1-1', packs: 2 }),
        expect.objectContaining({
          supplierId: 'halal-food-service',
          supplierProductId: 'DEMO-2-2',
          packs: 1
        }),
        expect.objectContaining({ supplierId: 'metro', supplierProductId: 'DEMO-3-3', packs: 2 })
      ])
    )
  })
  const review = await preparation.findByRole<HTMLButtonElement>('button', {
    name: 'Vérifier les paniers'
  })
  await waitFor(() => expect(review.disabled).toBe(false))
  fireEvent.click(review)
  const confirm = await preparation.findByRole<HTMLButtonElement>('button', {
    name: 'Confirmer le remplissage'
  })
  expect(previewBasketCarts).toHaveBeenCalledWith({ profileId, planId })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(preparation.getByRole('checkbox', { name: 'J’ai vérifié le panier Bullay’s' }))
  fireEvent.click(
    preparation.getByRole('checkbox', { name: 'J’ai vérifié le panier Halal Food Service' })
  )
  expect(confirm.disabled).toBe(true)
  expect(applyBasketCarts).not.toHaveBeenCalled()
  fireEvent.click(preparation.getByRole('checkbox', { name: 'J’ai vérifié le panier METRO' }))
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(applyBasketCarts).toHaveBeenCalledExactlyOnceWith({
      profileId,
      planId,
      confirmationId
    })
  )
})
