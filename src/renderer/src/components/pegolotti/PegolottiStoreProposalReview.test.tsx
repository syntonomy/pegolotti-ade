// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiStoreProposalReview as Review } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiStoreProposalReview } from './PegolottiStoreProposalReview'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const profile = vi.hoisted(() => ({ activeOrcaProfileId: 'restaurant' }))
vi.mock('@/store', () => ({
  useAppStore: Object.assign((select: (state: typeof profile) => unknown) => select(profile), {
    getState: () => profile
  })
}))

afterEach(cleanup)

it('uses the exact offered reference and leaves unverified evidence visible', async () => {
  const exact = {
    id: 'metro-exact',
    supplierId: 'metro',
    name: 'Lentilles vérifiées',
    observedAt: '2026-11-21T10:00:00Z'
  } as const
  const review: Review = {
    profileId: 'restaurant',
    uid: 'review-01',
    productId: 'article-01',
    revision: 3,
    canDecide: true,
    candidates: [
      {
        supplierId: 'metro',
        supplierProductId: 'metro-exact',
        kind: 'autre_conditionnement',
        quantityPerPack: 2.5,
        evidence: 'Concordance du GTIN',
        decision: 'pending',
        offer: exact
      },
      {
        supplierId: 'metro',
        supplierProductId: 'metro-unknown',
        kind: 'alternative',
        evidence: 'Ancienne piste encore à vérifier',
        decision: 'pending',
        offer: { ...exact, id: 'metro-different' }
      }
    ]
  }
  const onExamine = vi.fn()
  render(
    <PegolottiStoreProposalReview
      api={{ proposalReview: async () => review }}
      focus={{ profileId: 'restaurant', proposalUid: 'review-01', productId: 'article-01' }}
      refresh={0}
      suppliers={[]}
      onExamine={onExamine}
    />
  )
  const exactRow = (await screen.findByText('Concordance du GTIN')).closest('li')!
  fireEvent.click(within(exactRow).getByRole('button', { name: 'Examiner l’offre exacte' }))
  expect(onExamine).toHaveBeenCalledWith(
    exact,
    { profileId: 'restaurant', uid: 'review-01', revision: 3 },
    'autre_conditionnement',
    2.5
  )
  const unknownRow = screen.getByText('Ancienne piste encore à vérifier').closest('li')!
  expect(
    within(unknownRow).getByRole('button', { name: 'Examiner l’offre exacte' })
  ).toHaveProperty('disabled', true)
})
