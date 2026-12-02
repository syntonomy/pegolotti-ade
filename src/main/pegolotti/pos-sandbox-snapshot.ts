import * as z from 'zod'
import {
  posSandboxPaymentMethod,
  type PegolottiPosSandboxSnapshot
} from '../../shared/pegolotti-pos-sandbox'

const timestamp = z.iso.datetime({ offset: true })
export const posBoundaryCents = z
  .object({
    amount: z.object({
      numerator: z.string().regex(/^-?\d{1,18}$/u),
      denominator: z.string().regex(/^[1-9]\d{0,17}$/u)
    }),
    currency: z.literal('EUR'),
    taxBasis: z.enum(['HT', 'TTC']).nullable()
  })
  .transform(({ amount }) => {
    const numerator = 100n * BigInt(amount.numerator)
    const denominator = BigInt(amount.denominator)
    const cents = Number(numerator / denominator)
    if (numerator % denominator !== 0n || !Number.isSafeInteger(cents)) {
      throw new Error('Le montant de simulation ne peut pas être exprimé en centimes.')
    }
    return cents
  })

const optionalCents = posBoundaryCents.nullish().transform((value) => value ?? null)
const optionalLabel = z
  .string()
  .nullish()
  .transform((value) => value || null)
const totals = {
  ttc: posBoundaryCents,
  ht: posBoundaryCents,
  tax: posBoundaryCents,
  discount: posBoundaryCents
}
const ticket = z.object({
  id: z.string(),
  number: z.string(),
  date: z.iso.date(),
  occurredAt: timestamp,
  channel: z.string(),
  service: z.string(),
  session: z.string(),
  environment: z.literal('sandbox'),
  status: z.enum(['open', 'partial', 'paid', 'void']),
  source: z.enum(['simulateur', 'import-json']),
  voidReason: optionalLabel,
  lines: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        quantity: z.int(),
        unit: posBoundaryCents,
        rate: z.int(),
        ...totals
      })
    )
    .max(80),
  ...totals
})

const session = z.object({
  id: z.string(),
  day: z.iso.date(),
  terminal: z.string(),
  status: z.enum(['open', 'closed']),
  openedAt: timestamp,
  closedAt: timestamp.nullish().transform((value) => value ?? null),
  opening: posBoundaryCents,
  expected: optionalCents,
  counted: optionalCents,
  variance: optionalCents,
  reason: optionalLabel
})

const event = z.object({
  id: z.string(),
  at: timestamp,
  amount: posBoundaryCents,
  session: z.string()
})
const runtimeResult = z.object({
  revision: z.int().nonnegative(),
  duplicate: z.boolean().optional(),
  environment: z.literal('sandbox'),
  provider: z.literal('simulateur'),
  state: z.object({
    pos: z.object({
      environment: z.literal('sandbox'),
      currency: z.literal('EUR'),
      timezone: z.literal('Europe/Paris'),
      connection: z.object({ provider: z.literal('simulateur') }),
      tickets: z.array(ticket).max(1_200),
      sessions: z.array(session),
      payments: z.array(
        event.extend({ ticket: z.string(), method: posSandboxPaymentMethod, tip: posBoundaryCents })
      ),
      refunds: z.array(
        event.extend({
          ticket: z.string(),
          allocations: z.array(
            z.object({
              payment: z.string(),
              method: posSandboxPaymentMethod,
              amount: posBoundaryCents
            })
          )
        })
      ),
      movements: z.array(event)
    })
  })
})

type RuntimeTotals = z.infer<typeof ticket>
function centTotals({
  ttc,
  ht,
  tax,
  discount
}: Pick<RuntimeTotals, 'ttc' | 'ht' | 'tax' | 'discount'>) {
  return { ttcCents: ttc, htCents: ht, taxCents: tax, discountCents: discount }
}

export function readPosSandboxSnapshot(result: unknown): PegolottiPosSandboxSnapshot {
  const {
    environment,
    provider,
    revision,
    duplicate,
    state: { pos }
  } = runtimeResult.parse(result)
  return {
    environment,
    provider,
    revision,
    duplicate: duplicate ?? false,
    tickets: pos.tickets.map(
      ({
        id,
        session: sessionId,
        number,
        date,
        occurredAt,
        channel,
        service,
        status,
        source,
        voidReason,
        lines,
        ...amounts
      }) => ({
        id,
        sessionId,
        number,
        date,
        occurredAt,
        channel,
        service,
        status,
        source,
        voidReason,
        ...centTotals(amounts),
        lines: lines.map(({ id, name, quantity, unit, rate, ...amounts }) => ({
          id,
          name,
          quantity,
          unitTtcCents: unit,
          taxRateBps: rate,
          ...centTotals(amounts)
        }))
      })
    ),
    sessions: pos.sessions.map(
      ({
        id,
        day,
        terminal,
        status,
        openedAt,
        closedAt,
        opening,
        expected,
        counted,
        variance,
        reason
      }) => ({
        id,
        day,
        terminal,
        status,
        openedAt,
        closedAt,
        openingCents: opening,
        expectedCents: expected,
        countedCents: counted,
        varianceCents: variance,
        reason
      })
    ),
    payments: pos.payments.map(
      ({ id, ticket: ticketId, session: sessionId, at, amount, tip, method }) => ({
        id,
        ticketId,
        sessionId,
        at,
        amountCents: amount,
        tipCents: tip,
        method
      })
    ),
    refunds: pos.refunds.map(
      ({ id, ticket: ticketId, session: sessionId, at, amount, allocations }) => ({
        id,
        ticketId,
        sessionId,
        at,
        amountCents: amount,
        allocations: allocations.map(({ payment, method, amount }) => ({
          paymentId: payment,
          method,
          amountCents: amount
        }))
      })
    ),
    movements: pos.movements.map(({ id, session: sessionId, at, amount }) => ({
      id,
      sessionId,
      at,
      amountCents: amount
    }))
  }
}
