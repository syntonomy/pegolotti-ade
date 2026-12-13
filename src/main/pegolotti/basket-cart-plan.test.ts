import { expect, it } from 'vitest'
import { endOfBasketPlanDay } from './basket-cart-plan'

it('keeps a cart plan until the end of the Paris day it was calculated on', () => {
  expect(new Date(endOfBasketPlanDay(Date.parse('2026-12-13T09:15:00Z'))).toISOString()).toBe(
    '2026-12-13T23:00:00.000Z'
  )
  expect(new Date(endOfBasketPlanDay(Date.parse('2026-12-13T23:30:00Z'))).toISOString()).toBe(
    '2026-12-14T23:00:00.000Z'
  )
  expect(new Date(endOfBasketPlanDay(Date.parse('2026-07-01T21:59:00Z'))).toISOString()).toBe(
    '2026-07-01T22:00:00.000Z'
  )
})
