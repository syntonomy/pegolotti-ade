import * as z from 'zod'
import type {
  PegolottiPosSandboxCsv,
  PegolottiPosSandboxReport,
  PegolottiPosSandboxReportFilters
} from '../../shared/pegolotti-pos-sandbox-report'
import { posBoundaryCents } from './pos-sandbox-snapshot'

const revision = z.int().nonnegative()
const count = z.int().nonnegative()
const boundaryReport = z.object({
  environment: z.literal('sandbox'),
  revision,
  report: z.object({
    tickets: z.array(z.unknown()).max(1200),
    covers: count,
    count,
    gross: posBoundaryCents,
    discount: posBoundaryCents,
    refund: posBoundaryCents,
    ttc: posBoundaryCents,
    ht: posBoundaryCents,
    tax: posBoundaryCents,
    average: posBoundaryCents,
    outstanding: posBoundaryCents,
    collected: posBoundaryCents,
    tips: posBoundaryCents,
    taxRows: z.array(
      z.object({ rate: z.int().min(0).max(10_000), ht: posBoundaryCents, tax: posBoundaryCents })
    ),
    daily: z.array(z.object({ date: z.iso.date(), value: posBoundaryCents })),
    hourly: z
      .array(z.object({ hour: z.string().regex(/^(?:[01]\d|2[0-3])$/u), value: posBoundaryCents }))
      .max(24)
  })
})

const boundaryExport = z.object({
  revision,
  filename: z.literal('caisse-tickets.csv'),
  mimeType: z.literal('text/csv;charset=utf-8'),
  csv: z.string().startsWith('\uFEFF')
})

export function projectPosSandboxReport(
  value: unknown,
  filters: PegolottiPosSandboxReportFilters
): PegolottiPosSandboxReport {
  const { environment, revision, report } = boundaryReport.parse(value)
  return {
    environment,
    revision,
    filters,
    ticketCount: report.count,
    csvRowCount: report.tickets.length,
    covers: report.covers,
    grossCents: report.gross,
    discountCents: report.discount,
    refundCents: report.refund,
    netTtcCents: report.ttc,
    netHtCents: report.ht,
    taxCents: report.tax,
    averageCents: report.average,
    outstandingCents: report.outstanding,
    collectedCents: report.collected,
    tipsCents: report.tips,
    taxRows: report.taxRows.map(({ rate, ht, tax }) => ({
      rateBps: rate,
      htCents: ht,
      taxCents: tax
    })),
    daily: report.daily.map(({ date, value }) => ({ date, netTtcCents: value })),
    hourly: report.hourly.map(({ hour, value }) => ({ hour, netTtcCents: value }))
  }
}

export function projectPosSandboxCsv(
  value: unknown,
  expectedRevision: number
): PegolottiPosSandboxCsv {
  const exported = boundaryExport.parse(value)
  return exported.revision === expectedRevision
    ? { status: 'ready', suggestedName: 'caisse-sandbox-tickets.csv', csv: exported.csv }
    : { status: 'stale' }
}
