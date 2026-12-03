// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiBasketReceiptView } from '../../../../shared/pegolotti-basket-receipt'
import type {
  PegolottiBasketDraftChange,
  PegolottiBasketReferenceSelection
} from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiTreasuryProjectionView } from '../../../../shared/pegolotti-treasury-projection'
import { PegolottiBasketPlanner } from './PegolottiBasketPlanner'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const target = { profileId: 'restaurant', receiptId: '297209a2-ae77-442d-af77-880be8e16219' }
const product = {
  id: 'farine',
  name: 'Farine locale',
  unit: 'kg' as const,
  createdAt: '2026-11-20'
}
const draft = { needs: [{ productId: product.id, quantity: 10, maximumQuantity: 10 }], terms: [] }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opens the existing preparation with an unconfirmed reference and asks for its quantity', async () => {
  const trays = {
    ...product,
    id: '2a8a3567-7f47-43d8-a950-a61b351e2071',
    name: 'Plateaux repas',
    unit: 'piece' as const
  }
  const reference = {
    linkId: '50f40dd7-12a8-43cf-9b8e-b729cd406ec1',
    supplierId: 'metro',
    supplierProductId: 'meal-tray',
    offerName: 'Plateau kraft par 2',
    unit: 'piece',
    quantityPerPack: 2,
    variant: 'Kraft'
  } as const
  const selection: PegolottiBasketReferenceSelection = {
    kind: 'basket-draft-reference',
    profileId: target.profileId,
    productId: trays.id,
    reference,
    offerRevision: 'd'.repeat(64)
  }
  const savedNeeds = [
    {
      productId: trays.id,
      quantity: 4,
      maximumQuantity: 4,
      acceptAlternatives: false,
      requiredReference: reference
    }
  ]
  const saveBasketDraft = vi.fn(async () => ({
    revision: 'draft-b',
    draft: { needs: savedNeeds, terms: [] }
  }))
  const calculateBasket = vi.fn()
  vi.stubGlobal('api', {
    pegolotti: {
      basketDraft: async () => ({ needs: [], terms: [], revision: 'draft-a' }),
      saveBasketDraft,
      calculateBasket,
      restaurantStore: {
        product: async () => ({
          product: trays,
          offers: [
            {
              id: reference.linkId,
              supplierId: reference.supplierId,
              supplierProductId: reference.supplierProductId,
              kind: 'exact',
              endedAt: null,
              quantityPerPack: 2,
              packagingChanged: false
            }
          ]
        })
      }
    }
  })
  render(<PegolottiBasketPlanner profileId={target.profileId} draftChange={selection} />)
  const quantity = await screen.findByRole<HTMLInputElement>('spinbutton', {
    name: 'Quantité pour Plateaux repas'
  })
  expect(quantity.value).toBe('0')
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Calculer mes paniers' }).disabled
  ).toBe(true)
  expect(saveBasketDraft).not.toHaveBeenCalled()
  fireEvent.change(quantity, { target: { value: '4' } })
  fireEvent.blur(quantity)
  expect(
    screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Quantité maximale acceptée' }).value
  ).toBe('4')
  expect(quantity.form?.checkValidity()).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la préparation' }))
  await waitFor(() =>
    expect(saveBasketDraft).toHaveBeenCalledWith({
      profileId: target.profileId,
      expectedRevision: 'draft-a',
      needs: savedNeeds,
      referenceSelection: selection
    })
  )
  expect(calculateBasket).not.toHaveBeenCalled()
})

it('opens the exact historical calculation without restoring a fillable plan', async () => {
  const view: PegolottiBasketReceiptView = {
    status: 'matched',
    draft,
    draftRevision: 'draft-a',
    receipt: {
      receiptId: target.receiptId,
      calculatedAt: '2026-11-20T12:10:00Z',
      draftRevision: 'draft-a',
      commercialRevision: 'commercial-a',
      result: {
        status: 'optimal',
        lines: [
          {
            productId: product.id,
            productName: product.name,
            offerName: 'Farine METRO 5 kg',
            packText: 'Sac de 5 kg',
            alternative: true,
            supplierId: 'metro',
            supplierProductId: 'supplier-1',
            packs: 2,
            quantity: 10,
            unit: 'kg',
            subtotalCents: 1500
          }
        ],
        suppliers: [
          {
            supplierId: 'metro',
            subtotalCents: 1500,
            deliveryCents: 500,
            discountCents: 0,
            payableCents: 2000,
            deferredCreditCents: 0
          }
        ],
        payableCents: 2000,
        deferredCreditCents: 0
      }
    }
  }
  const basketReceipt = vi.fn(async (): Promise<PegolottiBasketReceiptView> => view)
  const treasuryProjection = vi.fn(async (): Promise<PegolottiTreasuryProjectionView> => ({
    status: 'historical',
    calculatedAt: view.receipt.calculatedAt,
    projection: {
      status: 'checked',
      budget: {
        revision: 7,
        updatedAt: '2026-11-20T10:00:00Z',
        origin: 'declared',
        currency: 'EUR',
        settings: { availableAmount: 18.005, reserveAmount: 1, taxBasis: 'TTC' }
      },
      directCashTtcEur: 16.5,
      remainingTtcEur: 1.505,
      cashFlowsHt: null
    }
  }))
  const basketDraft = vi.fn()
  const calculateBasket = vi.fn()
  const applyBasketCarts = vi.fn()
  vi.stubGlobal('api', {
    pegolotti: {
      basketReceipt,
      treasuryProjection,
      basketDraft,
      saveBasketDraft: vi.fn(),
      calculateBasket,
      applyBasketCarts,
      restaurantStore: { product: async () => ({ product }) }
    }
  })
  const renderPlanner = () =>
    render(<PegolottiBasketPlanner receiptTarget={target} profileId={target.profileId} />)

  renderPlanner()
  expect(await screen.findByRole('heading', { name: 'Préparation de commande' })).toBeTruthy()
  expect(await screen.findByText(/Farine METRO 5 kg/)).toBeTruthy()
  expect(screen.getByText('Sac de 5 kg · Alternative autorisée')).toBeTruthy()
  expect(screen.getByText(/^15,00\s€ HT$/u)).toBeTruthy()
  expect(await screen.findByText(/Projection historique/)).toBeTruthy()
  expect(screen.getByText(/1,505/)).toBeTruthy()
  const reviewButton = () => screen.queryByRole('button', { name: 'Vérifier les paniers' })
  expect(reviewButton()).toBeNull()
  expect(basketReceipt).toHaveBeenCalledWith(target)
  expect(treasuryProjection).toHaveBeenCalledWith(target)
  expect(basketDraft).not.toHaveBeenCalled()
  expect(calculateBasket).not.toHaveBeenCalled()
  expect(applyBasketCarts).not.toHaveBeenCalled()

  cleanup()
  basketReceipt.mockResolvedValue({
    status: 'draft-changed',
    draftRevision: 'draft-b',
    draft: { ...draft, needs: [{ productId: product.id, quantity: 5, maximumQuantity: 5 }] }
  })
  renderPlanner()
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Quantité pour Farine locale' })
        .value
    ).toBe('5')
  )
  expect(screen.queryByText(/Farine METRO 5 kg/)).toBeNull()
  expect(await screen.findByText(/Projection historique/)).toBeTruthy()
  expect(reviewButton()).toBeNull()
})

it('reviews a quantity proposed in chat and saves that revision without calculating or filling carts', async () => {
  const packageProduct = { ...product, name: 'Boîte kraft', unit: 'piece' as const }
  const change = {
    kind: 'basket-draft-change',
    profileId: 'restaurant',
    revision: 'draft-a',
    productId: product.id,
    productName: packageProduct.name,
    unit: 'piece',
    previousQuantity: 10,
    previousMaximumQuantity: 10,
    quantity: 12,
    maximumQuantity: 15
  } satisfies PegolottiBasketDraftChange
  const needs = [
    { productId: product.id, quantity: 12, maximumQuantity: 15, acceptAlternatives: false }
  ]
  const saveBasketDraft = vi.fn(async () => ({ revision: 'draft-b', draft: { ...draft, needs } }))
  const basketDraft = vi.fn(async () => ({ ...draft, revision: 'draft-a' }))
  const calculateBasket = vi.fn()
  const applyBasketCarts = vi.fn()
  vi.stubGlobal('api', {
    pegolotti: {
      basketDraft,
      saveBasketDraft,
      calculateBasket,
      applyBasketCarts,
      restaurantStore: { product: async () => ({ product: packageProduct }) }
    }
  })
  const renderPlanner = () =>
    render(<PegolottiBasketPlanner profileId={target.profileId} draftChange={change} />)
  renderPlanner()
  const quantity = () =>
    screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Quantité pour Boîte kraft' }).value
  await waitFor(() => expect(quantity()).toBe('12'))
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Calculer mes paniers' }).disabled
  ).toBe(true)
  expect(saveBasketDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la préparation' }))
  await waitFor(() =>
    expect(saveBasketDraft).toHaveBeenCalledWith({
      profileId: 'restaurant',
      expectedRevision: 'draft-a',
      needs
    })
  )
  expect(calculateBasket).not.toHaveBeenCalled()
  expect(applyBasketCarts).not.toHaveBeenCalled()

  cleanup()
  basketDraft.mockResolvedValue({ ...draft, revision: 'draft-c' })
  renderPlanner()
  await waitFor(() => expect(quantity()).toBe('10'))
  expect(screen.queryByRole('button', { name: 'Enregistrer la préparation' })).toBeNull()
})
