import * as z from 'zod'
import {
  posSandboxChannel,
  posSandboxService,
  type PegolottiPosSandboxReportRequest,
  type PegolottiPosSandboxReport,
  type PegolottiPosSandboxCsvRequest,
  type PegolottiPosSandboxCsv
} from './pegolotti-pos-sandbox-report'

const id = z.string().min(1).max(280)
const reason = z.string().trim().min(1).max(160)
const cents = z.int().nonnegative().max(100_000_000)
export const posSandboxPaymentMethod = z.enum(['cash', 'card', 'voucher', 'platform', 'transfer'])

const posSimulationCommand = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('create-ticket'),
    date: z.iso.date(),
    service: posSandboxService,
    channel: posSandboxChannel,
    lines: z
      .array(
        z.strictObject({
          name: reason,
          quantity: z.int().positive().max(1_000),
          unitTtcCents: cents,
          taxRateBps: z.int().nonnegative().max(10_000)
        })
      )
      .min(1)
      .max(80)
  }),
  z.strictObject({
    kind: z.literal('pay'),
    ticketId: id,
    method: posSandboxPaymentMethod,
    amountCents: cents.positive(),
    tipCents: cents.max(100_000).optional()
  }),
  z.strictObject({ kind: z.literal('void'), ticketId: id, reason }),
  z.strictObject({
    kind: z.literal('refund'),
    ticketId: id,
    lines: z
      .array(z.strictObject({ lineId: id, quantity: z.int().positive().max(1_000) }))
      .min(1)
      .max(80),
    reason
  }),
  z.strictObject({
    kind: z.literal('move-cash'),
    sessionId: id,
    amountCents: z.int().min(-10_000_000).max(10_000_000),
    reason
  }),
  z.strictObject({
    kind: z.literal('close'),
    sessionId: id,
    countedCents: cents,
    reason: reason.optional()
  })
])

export const posSandboxCommandRequest = z.strictObject({
  profileId: z.string().min(1).max(128),
  revision: z.int().nonnegative(),
  commandId: z.uuid(),
  command: posSimulationCommand
})

export type PegolottiPosSandboxCommandRequest = z.infer<typeof posSandboxCommandRequest>
export type PegolottiPosSandboxCommand = PegolottiPosSandboxCommandRequest['command']

type PosAmounts = {
  ttcCents: number | null
  htCents: number | null
  taxCents: number | null
  discountCents: number | null
}

type PosTicketLine = PosAmounts & {
  id: string
  name: string
  quantity: number
  unitTtcCents: number | null
  taxRateBps: number | null
}

export type PegolottiPosSandboxTicket = PosAmounts & {
  id: string
  sessionId: string
  number: string
  date: string
  occurredAt: string
  channel: string | null
  service: string | null
  status: 'open' | 'partial' | 'paid' | 'void'
  source: 'simulateur' | 'import-json' | null
  lines: PosTicketLine[]
  voidReason: string | null
}

export type PegolottiPosSandboxSession = {
  id: string
  status: 'open' | 'closed'
  day: string
  terminal: string
  openedAt: string | null
  closedAt: string | null
  openingCents: number | null
  expectedCents: number | null
  countedCents: number | null
  varianceCents: number | null
  reason: string | null
}

type PosPayment = {
  id: string
  at: string
  method: z.infer<typeof posSandboxPaymentMethod>
  amountCents: number
  tipCents: number
}

export type PegolottiPosSandboxSnapshot = {
  environment: 'sandbox'
  provider: 'simulateur'
  revision: number
  duplicate: boolean
  tickets: PegolottiPosSandboxTicket[]
  sessions: PegolottiPosSandboxSession[]
  payments: (PosPayment & { ticketId: string; sessionId: string })[]
  refunds: {
    id: string
    ticketId: string
    sessionId: string
    at: string
    amountCents: number
    allocations: { paymentId: string; method: PegolottiPosPayment['method']; amountCents: number }[]
  }[]
  movements: { id: string; sessionId: string; at: string; amountCents: number }[]
}

export type PegolottiPosSandboxCommandResult =
  | { status: 'applied'; snapshot: PegolottiPosSandboxSnapshot }
  | { status: 'refused'; reason: 'invalid' | 'conflict' | 'scope'; message: string }

export type PegolottiPosSandboxApi = {
  read(input: { profileId: string }): Promise<PegolottiPosSandboxSnapshot>
  apply(input: PegolottiPosSandboxCommandRequest): Promise<PegolottiPosSandboxCommandResult>
  report(input: PegolottiPosSandboxReportRequest): Promise<PegolottiPosSandboxReport>
  exportCsv(input: PegolottiPosSandboxCsvRequest): Promise<PegolottiPosSandboxCsv>
}
