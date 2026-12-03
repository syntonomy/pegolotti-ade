// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiInventoryView } from '../../../../shared/pegolotti-commercial-modules'
import { PegolottiInventoryObservation } from './PegolottiInventoryObservation'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

it('prefills the correction of an older exact movement and writes only on user confirmation', async () => {
  const movement = {
    commandId: 'c615d27d-bcc6-42fe-880f-805cb5159a71',
    revision: 2,
    quantity: 4,
    kind: 'receipt' as const,
    correctsEventId: null,
    occurredAt: '2026-11-22T06:00:00.000Z',
    recordedAt: '2026-11-22T07:00:00.000Z',
    attestation: 'Réception de recette'
  }
  const inventory: PegolottiInventoryView = {
    name: 'Farine de recette',
    productId: 'farine-a',
    identity: 'a'.repeat(64),
    unit: 'kg',
    revision: 7,
    observation: null,
    balance: { status: 'known', quantity: 4, consumed: null, lost: null },
    events: [],
    nextBefore: 3
  }
  const api = {
    readInventory: vi.fn(async (_profile: string, _product: string, before?: number) =>
      before === 3 ? { ...inventory, events: [movement] } : inventory
    ),
    recordInventory: vi.fn(async () => ({
      ...movement,
      kind: 'correction' as const,
      revision: 8,
      quantity: -1,
      recordedAt: '2026-11-22T08:00:00.000Z'
    }))
  }
  render(
    <PegolottiInventoryObservation
      api={api}
      productId="farine-a"
      profileId="restaurant"
      proposal={{
        kind: 'stock-correction-proposal',
        profileId: 'restaurant',
        productId: 'farine-a',
        name: inventory.name,
        unit: 'kg',
        identity: inventory.identity,
        expectedRevision: 7,
        correctsEventId: movement.commandId,
        eventRevision: 2,
        quantity: -1,
        reason: 'Un kilo en moins'
      }}
    />
  )
  const dialog = within(await screen.findByRole('dialog', { name: 'Corriger un mouvement' }))
  expect(dialog.getByLabelText(/Ajustement du solde/)).toHaveProperty('value', '-1')
  expect(dialog.getByLabelText('Motif de la correction')).toHaveProperty(
    'value',
    'Un kilo en moins'
  )
  const submit = dialog.getByRole('button', { name: 'Enregistrer le constat' })
  expect(submit).toHaveProperty('disabled', true)
  expect(api.recordInventory).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('checkbox'))
  fireEvent.click(submit)
  expect(await screen.findByText(/Correction enregistrée/)).toBeDefined()
  expect(api.recordInventory).toHaveBeenCalledExactlyOnceWith('restaurant', {
    productId: 'farine-a',
    identity: 'a'.repeat(64),
    unit: 'kg',
    quantity: -1,
    kind: 'correction',
    correctsEventId: 'c615d27d-bcc6-42fe-880f-805cb5159a71',
    expectedRevision: 7,
    commandId: expect.any(String),
    occurredAt: '2026-11-22T06:00:00.000Z',
    confirmedByUser: true,
    attestation: 'Un kilo en moins'
  })
})
