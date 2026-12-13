import { expect, it } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { replacementRuleObjection } from './restaurant-replacement-rules'

const product = (name: string, packaging: string, brand?: string): PegolottiCatalogueProduct => ({
  supplierId: 'metro',
  id: name,
  name,
  observedAt: '2026-12-01',
  packaging,
  ...(brand && { brand })
})
const updatedAt = '2026-12-01'

it('keeps a replacement aside unless the owner rules are attested on both references', () => {
  const cola = product('Cola 24 x 33 cl', '24 x 33 cl')
  const sameBrand = { brand: 'same-brand', size: 'close-size', updatedAt } as const
  const anyBrand = { brand: 'any-brand', size: 'close-size', updatedAt } as const
  expect(
    replacementRuleObjection(sameBrand, cola, product('Limonade 24 x 33 cl', '24 x 33 cl'))
  ).toBe('Vos règles de remplacement demandent la même marque.')
  expect(replacementRuleObjection(anyBrand, null, cola)).toBe(
    'Vos règles de remplacement se vérifient sur la référence de départ : indiquez-la.'
  )
  expect(
    replacementRuleObjection(anyBrand, cola, product('Limonade 12 x 50 cl', '12 x 50 cl'))
  ).toBe('Vos règles de remplacement demandent un poids ou volume unitaire proche.')
  expect(
    replacementRuleObjection(
      sameBrand,
      product('Cola 24 x 33 cl', '24 x 33 cl', 'Maison A'),
      product('Maison A cola 24 x 35 cl', '24 x 35 cl')
    )
  ).toBeNull()
})

it('applies only a strictly identical replacement until the owner answers', () => {
  const strict =
    'Tant que vous n’avez pas indiqué quels remplacements vous acceptez, seul un remplacement strictement identique (même marque, même poids ou volume, même conditionnement) est appliqué.'
  const cola = product('Cola 24 x 33 cl', '24 x 33 cl', 'Maison A')
  expect(
    replacementRuleObjection(null, cola, product('Cola 24 x 33 cl', '24 x 33 cl', 'Maison B'))
  ).toBe(strict)
  expect(
    replacementRuleObjection(null, cola, product('Cola 24 x 35 cl', '24 x 35 cl', 'Maison A'))
  ).toBe(strict)
  expect(
    replacementRuleObjection(null, cola, product('Cola 12 x 33 cl', '12 x 33 cl', 'Maison A'))
  ).toBe(strict)
  expect(
    replacementRuleObjection(null, cola, product('Cola zéro 24 x 33 cl', '24 x 33 cl', 'Maison A'))
  ).toBeNull()
  expect(
    replacementRuleObjection(
      null,
      product('Huile Lesieur', '', 'Lesieur'),
      product('Huile Lesieur friture', '', 'Lesieur')
    )
  ).toBe(strict)
})
