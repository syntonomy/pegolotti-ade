import { expect, it } from 'vitest'
import { listedSupplierAvailability, readReportedStockQuantity } from './supplier-stock-evidence'

it('treats unlimited-stock placeholders as unpublished and stocked orderable listings as available', () => {
  expect(readReportedStockQuantity('2147482081')).toBeNull()
  expect(readReportedStockQuantity('-1386')).toBe(-1386)
  const evidence = (reportedQuantity: number | null) => ({
    stockEvidence: { reportedQuantity, orderAllowed: true, outOfStockOrderAllowed: true }
  })
  expect(listedSupplierAvailability(evidence(12))).toBe('available')
  expect(listedSupplierAvailability(evidence(-1386))).toBe('unknown')
  expect(listedSupplierAvailability(evidence(readReportedStockQuantity(9_868_927)))).toBe('unknown')
  expect(listedSupplierAvailability({ ...evidence(12), availability: 'unavailable' })).toBe(
    'unavailable'
  )
})
