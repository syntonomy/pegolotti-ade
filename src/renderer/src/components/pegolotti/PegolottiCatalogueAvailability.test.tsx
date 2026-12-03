// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiCatalogueState } from '../../../../shared/pegolotti-catalogue'
import type { PegolottiCatalogueLiveOffer as LiveOffer } from '../../../../shared/pegolotti-catalogue-live-offer'
import { PegolottiCatalogueImport } from './PegolottiCatalogueImport'
import {
  PegolottiCatalogueProductDialog,
  type CatalogueVerifiedOffer
} from './PegolottiCatalogueProductDialog'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

function ProductDialog(
  props: Omit<ComponentProps<typeof PegolottiCatalogueProductDialog>, 'onOfferVerified'>
) {
  const [offer, setOffer] = useState<CatalogueVerifiedOffer>()
  return (
    <PegolottiCatalogueProductDialog {...props} verifiedOffer={offer} onOfferVerified={setOffer} />
  )
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ activeOrcaProfileId: null })
})

it('keeps the negative supplier quantity while showing that the reference is orderable', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'local-restaurant' })
  const read = vi.fn(async (): Promise<LiveOffer> => ({
    status: 'verified',
    observedAt: '2026-11-25T10:32:00.000Z',
    amountCents: 5499,
    taxBasis: 'HT',
    availability: 'unknown',
    stockPacks: null,
    stockEvidence: {
      reportedQuantity: -1386,
      orderAllowed: true,
      outOfStockOrderAllowed: true
    },
    packaging: '5 sachets de 2 kg',
    minQuantity: null,
    quantityStep: 1,
    fulfillment: 'delivery',
    deliveryOn: null,
    validThrough: null
  }))
  render(
    <ProductDialog
      product={{
        supplierId: 'halal-food-service',
        id: '314:0',
        name: 'Mozzarella',
        observedAt: '2026-11-20T15:01:23.393Z',
        availability: 'unknown',
        stockEvidence: {
          reportedQuantity: -1386,
          orderAllowed: null,
          outOfStockOrderAllowed: true
        }
      }}
      supplierName="Halal Food Service"
      showPromotion={false}
      readImage={async () => null}
      readLiveOffer={read}
      onClose={() => undefined}
      canAdd={false}
      disabled={false}
      quantity={0}
      onSetQuantity={vi.fn()}
    />
  )
  expect(screen.getByText('À vérifier')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier l’offre en direct' }))
  expect(await screen.findByText('Commandable hors stock')).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Stock' }), { key: 'Enter' })
  expect(screen.getAllByText(/-1\s*386/u)).toHaveLength(1)
  expect(screen.queryByText('À vérifier')).toBeNull()
  expect(screen.queryByText('Indisponible')).toBeNull()
})

it('plots signed supplier stock changes as steps through the last confirmed observation', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'local-restaurant' })
  const readStockHistory = vi.fn(async () => [
    {
      observedAt: '2026-11-23T09:00:00.000Z',
      lastSeenAt: '2026-11-23T09:00:00.000Z',
      reportedQuantity: -8,
      orderAllowed: true,
      outOfStockOrderAllowed: true
    },
    {
      observedAt: '2026-11-24T09:00:00.000Z',
      lastSeenAt: '2026-11-25T09:00:00.000Z',
      reportedQuantity: 0,
      orderAllowed: true,
      outOfStockOrderAllowed: false
    }
  ])
  render(
    <ProductDialog
      product={{
        supplierId: 'halal-food-service',
        id: '314:0',
        name: 'Mozzarella',
        observedAt: '2026-11-25T09:00:00.000Z',
        availability: 'unknown'
      }}
      supplierName="Halal Food Service"
      showPromotion={false}
      readImage={async () => null}
      readStockHistory={readStockHistory}
      onClose={() => undefined}
      canAdd={false}
      disabled={false}
      quantity={0}
      onSetQuantity={vi.fn()}
    />
  )
  expect(readStockHistory).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Stock' }), { key: 'Enter' })
  const curve = await screen.findByRole('img', { name: /quantité déclarée/u })
  const coordinates = curve
    .querySelector('polyline')!
    .getAttribute('points')!
    .split(' ')
    .map((point) => point.split(',').map(Number))
  expect(coordinates.map(([x]) => x)).toEqual([0, 50, 50, 100])
  expect(coordinates[0]![1]).toEqual(coordinates[1]![1])
  expect(coordinates[2]![1]).toEqual(coordinates[3]![1])
  expect(coordinates[0]![1]).toBeGreaterThan(coordinates[2]![1]!)
  const history = within(screen.getByRole('table'))
  expect(history.getByRole('cell', { name: '-8' })).toBeTruthy()
  expect(history.getByRole('cell', { name: '0' })).toBeTruthy()
  expect(readStockHistory).toHaveBeenCalledWith({
    profileId: 'local-restaurant',
    supplierId: 'halal-food-service',
    productId: '314:0'
  })
})

it('removes the import banner whenever the importer settles', () => {
  const state: PegolottiCatalogueState = {
    supplierId: 'halal-food-service',
    status: 'running',
    count: 396,
    batches: 4,
    inspectedCount: 200,
    expectedCount: 400,
    error: null,
    updatedAt: '2026-11-21T19:48:00.000Z',
    importAvailable: true,
    cartAvailable: true,
    canChangeVariant: false
  }
  const { rerender } = render(<PegolottiCatalogueImport state={state} starting={false} />)
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50')
  for (const status of ['partial', 'failed', 'paused', 'complete'] as const) {
    rerender(<PegolottiCatalogueImport state={{ ...state, status }} starting={false} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  }
})
