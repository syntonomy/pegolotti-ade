import { expect, it } from 'vitest'
import {
  restaurantGenericProductName,
  restaurantPurchaseProductName
} from './restaurant-product-name'

it('removes documented supplier pack labels and slice counts from an article name', () => {
  const offer = {
    supplierId: 'metro',
    id: 'bacon',
    name: 'Bacon de dinde tranché halal 20 tranches (sachet de 300 g) ID’HALAL',
    brand: 'ID’HALAL',
    category: 'Charcuterie / Bacon de dinde',
    observedAt: '2026-11-25T00:00:00.000Z'
  } as const
  expect(restaurantPurchaseProductName(offer.name, 'kg', '300g', offer)).toBe(
    'Bacon de dinde tranché halal'
  )
  expect(
    restaurantPurchaseProductName('BACON DINDE HALAL 20T 300G', 'kg', '300g', offer, 'sentence')
  ).toBe('Bacon dinde halal')
  expect(
    restaurantPurchaseProductName('BACON DINDE HALAL 20T 300G', 'kg', '300g', null, 'sentence')
  ).toBe('Bacon dinde halal 20T')
})

it('separates a documented outer pack from the actual size and type of the product', () => {
  expect(restaurantPurchaseProductName('Cristaline fraise 24 × 50 cl', 'l', '24x50cl', null)).toBe(
    'Cristaline fraise 50 cl'
  )
  expect(
    restaurantPurchaseProductName('Sacs-poubelle grand 140L x 100', 'piece', '100pc', null)
  ).toBe('Sacs-poubelle grand 140 L')
  expect(
    restaurantPurchaseProductName('25 VERRE REUTILISABLE 33CL', 'piece', '25pc', null, 'sentence')
  ).toBe('Verre reutilisable 33cl')
  expect(restaurantPurchaseProductName('Frites 6/6 2,5 kg', 'kg', '2500g', null)).toBe('Frites 6/6')
})

it('strips a documented approximate mass without inferring which of two sizes to remove', () => {
  expect(
    restaurantPurchaseProductName('COMTÉ AOP 18 MOIS 1,2KGENV', 'kg', '1.2kg', null, 'sentence')
  ).toBe('Comté AOP 18 mois')
  expect(restaurantPurchaseProductName('Mozzarella 1 kg + 250 g', 'kg', '1kg', null)).toBe(
    'Mozzarella 1 kg + 250 g'
  )
  expect(restaurantPurchaseProductName('Sachet de 1 kg', 'kg', '1kg', null)).toBe('Sachet de 1 kg')
})

it('distinguishes trailing parcel multiplication and paper grammage from product volume', () => {
  expect(restaurantPurchaseProductName('Cola zéro 33clx24', 'l', '24x33cl', null)).toBe(
    'Cola zéro 33 cl'
  )
  expect(restaurantPurchaseProductName('Gobelet baroque 25 cl x 50', 'piece', '50pc', null)).toBe(
    'Gobelet baroque 25 cl'
  )
  expect(
    restaurantPurchaseProductName('Doseur à bille 3 cl bleu x 2', 'piece', null, {
      supplierId: 'metro',
      id: 'doseur',
      name: 'Doseur à bille 3 cl bleu x 2',
      packaging: '2 pièces',
      observedAt: '2026-11-25T00:00:00.000Z'
    })
  ).toBe('Doseur à bille 3 cl bleu')
  expect(
    restaurantPurchaseProductName('Ramette papier 500 feuilles A4 80 g/m²', 'piece', null, null)
  ).toBe('Ramette papier 500 feuilles A4 80 g/m²')
  expect(
    restaurantPurchaseProductName(
      'Ramette papier A4 80 g par m2 — colis de 5 pièces',
      'piece',
      '5pc',
      null
    )
  ).toBe('Ramette papier A4 80 g par m2')
  expect(restaurantPurchaseProductName('Sauce mc chicken 3 ltr', 'l', null, null)).toBe(
    'Sauce mc chicken 3 ltr'
  )
  expect(
    restaurantPurchaseProductName('1/32 COMTÉ AOP 18M 1,2KGENV RJ', 'kg', '1.2kg', null, 'sentence')
  ).toBe('1/32 comté AOP 18M RJ')
})

it('puts the documented contents of food and cleaning products in the supplier offer', () => {
  const offer = {
    supplierId: 'metro',
    id: 'beurre',
    name: 'Beurre doux portion 100 x 10 g soit 1 kg',
    category: 'Frais / Crèmerie / Beurre',
    packaging: '1 Pièce',
    observedAt: '2026-11-25T00:00:00.000Z'
  } as const
  expect(restaurantGenericProductName(offer.name, 'piece', offer, 1)).toBe('Beurre doux portion')
  expect(
    restaurantGenericProductName(
      'Jus de pomme 1,5 L',
      'l',
      {
        ...offer,
        name: 'Jus de pomme 1,5 L',
        category: 'Frais / Jus de fruits'
      },
      1.5
    )
  ).toBe('Jus de pomme')
  expect(
    restaurantGenericProductName(
      'Filet de poulet 960 gr calibre 120 gr',
      'piece',
      {
        ...offer,
        name: 'Filet de poulet 960 gr calibre 120 gr',
        category: 'Viandes surgelées'
      },
      null
    )
  ).toBe('Filet de poulet calibre 120 gr')
})

it('retains the capacity and dimensions of non-consumable products', () => {
  const offer = {
    supplierId: 'metro',
    id: 'container',
    name: 'Broc gradué 1 L x 2',
    category: 'Non alimentaire / Ustensile de mesure',
    packaging: '1 Pièce',
    observedAt: '2026-11-25T00:00:00.000Z'
  } as const
  expect(restaurantGenericProductName(offer.name, 'l', offer, 1)).toBe('Broc gradué 1 L')
  expect(
    restaurantGenericProductName(
      'Plateau inox 60 x 40 cm x 5',
      'piece',
      {
        ...offer,
        name: 'Plateau inox 60 x 40 cm x 5'
      },
      1
    )
  ).toBe('Plateau inox 60 x 40 cm')
  expect(
    restaurantGenericProductName(
      'Boîte repas 20 x 20 x 5 x 20 PCS',
      'piece',
      {
        ...offer,
        name: 'Boîte repas 20 x 20 x 5 x 20 PCS'
      },
      1
    )
  ).toBe('Boîte repas 20 x 20 x 5')
})
