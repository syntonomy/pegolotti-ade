import * as z from 'zod'

export const posSandboxChannel = z.enum(['Sur place', 'À emporter', 'Livraison'])
export const posSandboxService = z.enum(['Déjeuner', 'Dîner', 'Petit-déjeuner'])

const reportFilters = z.strictObject({
  from: z.iso.date(),
  to: z.iso.date(),
  channel: posSandboxChannel.optional(),
  service: posSandboxService.optional()
})

export const posSandboxReportFilters = reportFilters.refine(({ from, to }) => from <= to)
export const posSandboxReportRequest = z.strictObject({
  profileId: z.string().min(1).max(128),
  filters: posSandboxReportFilters
})
export const posSandboxCsvRequest = posSandboxReportRequest.extend({
  expectedRevision: z.int().nonnegative()
})

export type PegolottiPosSandboxReportFilters = z.input<typeof posSandboxReportFilters>
export type PegolottiPosSandboxReportRequest = z.input<typeof posSandboxReportRequest>
export type PegolottiPosSandboxCsvRequest = z.input<typeof posSandboxCsvRequest>

export type PegolottiPosSandboxReport = {
  environment: 'sandbox'
  revision: number
  filters: PegolottiPosSandboxReportFilters
  ticketCount: number
  csvRowCount: number
  covers: number
  grossCents: number
  discountCents: number
  refundCents: number
  netTtcCents: number
  netHtCents: number
  taxCents: number
  averageCents: number
  outstandingCents: number
  collectedCents: number
  tipsCents: number
  taxRows: { rateBps: number; htCents: number; taxCents: number }[]
  daily: { date: string; netTtcCents: number }[]
  hourly: { hour: string; netTtcCents: number }[]
}

export type PegolottiPosSandboxCsv =
  | { status: 'ready'; suggestedName: string; csv: string }
  | { status: 'stale' }
