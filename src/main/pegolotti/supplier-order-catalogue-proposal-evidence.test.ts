import { expect, it } from 'vitest'
import {
  orderCatalogueAvailabilityProof,
  validateOrderCatalogueProposalOffers
} from './supplier-order-catalogue-proposal-evidence'

it('uses the independent date of a verified source absence and lets a newer catalogue observation supersede it', () => {
  const sourceAbsence = {
    proofVersion: 1,
    status: 410,
    observedAt: Date.parse('2026-11-19T07:12:00.000Z')
  }
  expect(
    orderCatalogueAvailabilityProof(
      { availability: 'unavailable', observedAt: '2026-11-17T08:00:00.000Z' },
      sourceAbsence
    )
  ).toEqual({
    source: 'verified-source-absence',
    availability: 'unavailable',
    observedAt: '2026-11-19T07:12:00.000Z',
    httpStatus: 410
  })
  expect(
    orderCatalogueAvailabilityProof(
      { availability: 'available', observedAt: '2026-11-20T10:30:00.000Z' },
      sourceAbsence
    )
  ).toEqual({
    source: 'catalogue',
    availability: 'available',
    observedAt: '2026-11-20T10:30:00.000Z'
  })
  expect(
    orderCatalogueAvailabilityProof(
      { availability: 'unavailable', observedAt: null },
      { ...sourceAbsence, proofVersion: 0 }
    )
  ).toEqual({ source: 'catalogue', availability: 'unavailable', observedAt: null })
})

it('identifies rejected offers before publication while permitting an attested replacement', () => {
  const candidates = [
    {
      productId: 'withdrawn-offer',
      availabilityProof: orderCatalogueAvailabilityProof(
        { availability: 'unavailable', observedAt: '2026-11-17T08:00:00.000Z' },
        { proofVersion: 1, status: 404, observedAt: Date.parse('2026-11-19T07:12:00.000Z') }
      )
    },
    {
      productId: 'absent-offer',
      availabilityProof: orderCatalogueAvailabilityProof(null)
    },
    {
      productId: 'candidate-for-review',
      availabilityProof: orderCatalogueAvailabilityProof({ observedAt: '2026-11-18T07:00:00.000Z' })
    }
  ]
  expect(
    validateOrderCatalogueProposalOffers('metro', candidates, [
      { fournisseur: 'metro', produit: 'withdrawn-offer' },
      { fournisseur: 'metro', produit: 'absent-offer' },
      { fournisseur: 'metro', produit: 'similar-but-outside-case' },
      { fournisseur: 'bullays', produit: 'candidate-for-review' }
    ])
  ).toEqual({
    kind: 'refused-before-publication',
    issues: [
      {
        code: 'candidate-unavailable',
        productId: 'withdrawn-offer',
        proof: {
          source: 'verified-source-absence',
          availability: 'unavailable',
          observedAt: '2026-11-19T07:12:00.000Z',
          httpStatus: 404
        }
      },
      {
        code: 'candidate-missing',
        productId: 'absent-offer',
        proof: { source: 'missing-catalogue-item', availability: 'unknown', observedAt: null }
      },
      { code: 'candidate-not-attested', productId: 'similar-but-outside-case' },
      { code: 'supplier-mismatch', productId: 'candidate-for-review' }
    ],
    next: 'choose-other-candidates-or-report-insufficient-evidence'
  })
  expect(
    validateOrderCatalogueProposalOffers('metro', candidates, [
      { fournisseur: 'metro', produit: 'candidate-for-review' }
    ])
  ).toBeNull()
  expect(
    validateOrderCatalogueProposalOffers('metro', candidates, [
      { fournisseur: 'metro', produit: 'candidate-for-review' },
      { fournisseur: 'metro', produit: 'candidate-for-review' }
    ])
  ).toMatchObject({ issues: [{ code: 'duplicate-candidate', productId: 'candidate-for-review' }] })
})
