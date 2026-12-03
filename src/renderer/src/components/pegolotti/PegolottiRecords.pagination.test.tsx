// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { PegolottiPrice } from '../../../../shared/pegolotti'
import { PegolottiRecords } from './PegolottiRecords'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

function catalogue(name: string, supplierId: PegolottiPrice['supplierId']): PegolottiPrice[] {
  return Array.from({ length: 30 }, (_, index) => ({
    supplierId,
    reference: `${index + 1}`,
    name: `${name} ${index + 1}`,
    unit: 'kg',
    currency: 'EUR',
    amountCents: 475,
    previousAmountCents: 450,
    observedAt: '2026-11-20T13:00:00.000Z'
  }))
}

it('returns to the start of matching prices when the supplier changes after paging', () => {
  const suppliers = [
    { id: 'bullays', name: 'Bullay’s' },
    { id: 'halal-food-service', name: 'Halal Food Service' }
  ] as const
  const props = {
    suppliers,
    layout: 'table',
    view: 'prices',
    invoices: [],
    openInvoice: () => {},
    openingInvoice: null,
    invoiceError: null
  } as const

  const { rerender } = render(
    <PegolottiRecords {...props} prices={catalogue('Pommes', 'bullays')} paginationKey="bullays" />
  )
  expect(screen.getByText('Pommes 1')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
  expect(screen.getByText('Pommes 30')).toBeTruthy()
  expect(screen.queryByText('Pommes 1')).toBeNull()

  rerender(
    <PegolottiRecords
      {...props}
      prices={catalogue('Poires', 'halal-food-service')}
      paginationKey="halal-food-service"
    />
  )
  expect(screen.getByText('Poires 1')).toBeTruthy()
  expect(screen.queryByText('Poires 30')).toBeNull()
})
