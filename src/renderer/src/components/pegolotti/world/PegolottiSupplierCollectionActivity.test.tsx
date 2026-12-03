// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiSupplierWork } from '../../../../../shared/pegolotti-supplier-collection-activity'
import { PegolottiSupplierCollectionActivity } from './PegolottiSupplierCollectionActivity'
import { installFrenchPegolottiUi } from '../pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const desktop = vi.hoisted(() => ({
  activeOrcaProfileId: 'restaurant',
  orcaProfileSwitching: false,
  navigate: vi.fn(() => true)
}))
vi.mock('@/app-shell/pegolotti-navigation-intent', () => ({
  requestPegolottiNavigation: desktop.navigate
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => desktop } }))
afterEach(cleanup)

it('opens each concurrent supplier job on its own surface and refuses a profile that changed', () => {
  const work: PegolottiSupplierWork[] = [
    {
      key: 'catalogue-1',
      kind: 'catalogue',
      supplierId: 'bullays',
      supplierName: 'Bullay’s',
      phase: 'running',
      progress: { count: 4, total: null, unit: 'reference' }
    },
    {
      key: 'metro-invoices',
      kind: 'metro-backfill',
      supplierId: 'metro',
      supplierName: 'METRO',
      phase: 'paused',
      progress: { count: 8, total: 12, unit: 'pdf' }
    }
  ]
  render(<PegolottiSupplierCollectionActivity profileId="restaurant" work={work} />)
  expect(screen.getByText('4 références examinées')).toBeTruthy()
  expect(screen.getByText('8 sur 12 PDF enregistrés')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /ouvrir.*collecte du catalogue/iu }))
  fireEvent.click(screen.getByRole('button', { name: /ouvrir.*rattrapage des factures/iu }))
  expect(desktop.navigate.mock.calls).toEqual([
    [{ destination: 'catalogue', supplierId: 'bullays' }],
    [{ destination: 'invoices', supplierId: 'metro' }]
  ])
  desktop.activeOrcaProfileId = 'another-restaurant'
  fireEvent.click(screen.getByRole('button', { name: /ouvrir.*rattrapage des factures/iu }))
  expect(desktop.navigate).toHaveBeenCalledTimes(2)
})
