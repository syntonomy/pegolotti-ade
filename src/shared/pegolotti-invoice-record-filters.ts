import * as z from 'zod'
import type { PegolottiInvoice } from './pegolotti'
import { pegolottiRecordSearch, pegolottiRecordWithinDates } from './pegolotti-price-record-filters'

export const pegolottiInvoiceFiltersSchema = z
  .strictObject({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    query: z.string().trim().min(1).max(120).optional()
  })
  .refine(({ from, to }) => !from || !to || from <= to)

export type PegolottiInvoiceFilters = z.infer<typeof pegolottiInvoiceFiltersSchema>

export function pegolottiInvoiceRecordFilter({ from, to, query }: PegolottiInvoiceFilters) {
  const search = pegolottiRecordSearch(query ?? '')
  return (
    { issuedOn, number, fileName }: Pick<PegolottiInvoice, 'issuedOn' | 'number' | 'fileName'>,
    supplierName?: string
  ): boolean =>
    pegolottiRecordWithinDates(issuedOn, from, to) && search(number, fileName, supplierName)
}
