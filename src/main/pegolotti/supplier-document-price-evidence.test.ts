import { expect, it } from 'vitest'
import { packagingEvidence } from './supplier-document-price-evidence'
import { purchasePackSize } from './purchase-pack-size'

it.each(['Cola Cherry 33CL_X24', 'Cola Cherry 33 cl x 24', 'Cola Cherry 24 × 33 cl'])(
  'preserves the full pack volume in %s',
  (label) => {
    expect(purchasePackSize(packagingEvidence(label))).toEqual({
      unit: 'l',
      amount: 7.92,
      pieces: 24
    })
  }
)
