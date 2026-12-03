import { Badge } from '@/components/ui/badge'
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type {
  PegolottiPosSandboxSession,
  PegolottiPosSandboxSnapshot,
  PegolottiPosSandboxTicket
} from '../../../../shared/pegolotti-pos-sandbox'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type PosPayment = PegolottiPosSandboxSnapshot['payments'][number]
type CashEntry = { id: string; at: string; amountCents: number }

export const posTicketStatuses: Record<PegolottiPosSandboxTicket['status'], string> = {
  open: 'À encaisser',
  partial: 'Paiement partiel',
  paid: 'Encaissé',
  void: 'Annulé'
}
const paymentMethods: Record<PosPayment['method'], string> = {
  cash: 'Espèces',
  card: 'Carte',
  voucher: 'Titres restaurant',
  platform: 'Plateforme',
  transfer: 'Virement'
}
const parisTime = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris'
})
const taxRate = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 })

export function formatPosAmount(cents: number | null, signed = false): string {
  return cents === null ? 'Non renseigné' : formatPegolottiAmount(cents, signed)
}

function dateTime(value: string | null): string {
  return value ? parisTime.format(new Date(value)) : 'Non renseigné'
}

function CashEntries({
  title,
  entries,
  signed = false
}: {
  title: string
  entries: readonly (CashEntry | PosPayment)[]
  signed?: boolean
}) {
  const t = useTranslate()
  return (
    <div className="space-y-1">
      <h3 className="font-medium">{title}</h3>
      {entries?.length ? (
        <ul className="divide-y divide-border">
          {entries.map((entry, index) => (
            <li
              key={`${entry.id}:${index}`}
              className="flex flex-wrap justify-between gap-1 py-1 text-sm"
            >
              <span>
                {'method' in entry && `${paymentMethods[entry.method]} · `}
                {dateTime(entry.at)}
              </span>
              <span className="tabular-nums">
                {formatPosAmount(entry.amountCents, signed)}
                {'tipCents' in entry &&
                  entry.tipCents > 0 &&
                  t('pegolotti.desktop.e671bac6128c', ' · Tip {{value0}}', {
                    value0: formatPosAmount(entry.tipCents)
                  })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          {t('pegolotti.desktop.ba9fda2a15a1', 'No movements saved.')}
        </p>
      )}
    </div>
  )
}

function MoneyFacts({
  rows
}: {
  rows: readonly { label: string; amount: number | null; signed?: boolean }[]
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 rounded-md border border-border p-3 @lg/pego:grid-cols-4">
      {rows.map(({ label, amount, signed }) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{formatPosAmount(amount, signed)}</dd>
        </div>
      ))}
    </dl>
  )
}

type TicketPresentation = PegolottiPosSandboxTicket & {
  payments: PosPayment[]
  refunds: CashEntry[]
}

export function PegolottiPosTicketDetail({ ticket }: { ticket: TicketPresentation }) {
  const t = useTranslate()
  return (
    <>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {t('pegolotti.desktop.d1f40fe46339', 'Receipt')} {ticket.number}
          </CardTitle>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">{posTicketStatuses[ticket.status]}</Badge>
            <Badge variant="secondary">{t('pegolotti.desktop.09835649d051', 'Sandbox')}</Badge>
          </div>
        </div>
        <CardDescription>
          {dateTime(ticket.occurredAt)} {t('pegolotti.desktop.a6ffe2aae837', '· Local simulation')}
          {ticket.channel && ` · ${ticket.channel}`}
          {ticket.service && ` · ${ticket.service}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <MoneyFacts
          rows={[
            {
              label: t('pegolotti.desktop.78c4e723a567', 'Total including tax'),
              amount: ticket.ttcCents
            },
            {
              label: t('pegolotti.desktop.a12e2946b91d', 'Total excluding tax'),
              amount: ticket.htCents
            },
            {
              label: t('pegolotti.desktop.fc39f49023e2', 'VAT'),
              amount: ticket.taxCents
            },
            {
              label: t('pegolotti.desktop.6e7c9ebcb403', 'Discount'),
              amount: ticket.discountCents
            }
          ]}
        />
        {ticket.voidReason && (
          <p>
            {t('pegolotti.desktop.f5b6a84ca2cb', 'Cancellation reason ·')} {ticket.voidReason}
          </p>
        )}
        <section className="space-y-2">
          <h3 className="font-medium">{t('pegolotti.desktop.3e52afc38b1e', 'Receipt lines')}</h3>
          {ticket.lines.length === 0 ? (
            <p className="text-muted-foreground">
              {t('pegolotti.desktop.9e023cd90bbb', 'No lines saved.')}
            </p>
          ) : (
            <div className="scrollbar-sleek overflow-x-auto">
              <table
                className="w-full text-left"
                aria-label={t('pegolotti.desktop.07125ba70708', 'Receipt tax lines')}
              >
                <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
                  <tr>
                    {['Article', 'Qté', 'Unitaire TTC', 'TVA', 'Total HT', 'Total TTC'].map(
                      (header) => (
                        <th key={header} className="px-2 py-2 font-medium" scope="col">
                          {header}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {ticket.lines.map((line) => (
                    <tr key={line.id}>
                      <th scope="row" className="min-w-28 px-2 py-2 text-left font-medium">
                        {line.name}
                      </th>
                      <td className="p-2 tabular-nums">{line.quantity}</td>
                      <td className="p-2 whitespace-nowrap tabular-nums">
                        {formatPosAmount(line.unitTtcCents)}
                      </td>
                      <td className="p-2 whitespace-nowrap tabular-nums">
                        {line.taxRateBps === null
                          ? t('pegolotti.desktop.cb42ed7a2093', 'Rate not provided')
                          : taxRate.format(line.taxRateBps / 10_000)}
                        <span className="block text-xs text-muted-foreground">
                          {formatPosAmount(line.taxCents)}
                        </span>
                      </td>
                      <td className="p-2 whitespace-nowrap tabular-nums">
                        {formatPosAmount(line.htCents)}
                      </td>
                      <td className="p-2 whitespace-nowrap tabular-nums">
                        {formatPosAmount(line.ttcCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <CashEntries
          title={t('pegolotti.desktop.a207a294cfd1', 'Receipts')}
          entries={ticket.payments}
        />
        <CashEntries
          title={t('pegolotti.desktop.77c19a93c397', 'Refunds')}
          entries={ticket.refunds}
        />
      </CardContent>
    </>
  )
}

export function PegolottiPosClosedSession({
  session
}: {
  session: PegolottiPosSandboxSession & {
    cashPayments: PosPayment[]
    cashRefunds: CashEntry[]
    cashMovements: CashEntry[]
  }
}) {
  const t = useTranslate()
  return (
    <>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {t('pegolotti.desktop.c6078e2d19c0', 'Closing on')} {formatPegolottiDate(session.day)}
          </CardTitle>
          <Badge variant="secondary">{t('pegolotti.desktop.09835649d051', 'Sandbox')}</Badge>
        </div>
        <CardDescription>
          {session.terminal} · {dateTime(session.closedAt)}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          {t('pegolotti.desktop.171dcdefc3b1', 'Opening ·')} {dateTime(session.openedAt)}
        </p>
        <MoneyFacts
          rows={[
            {
              label: t('pegolotti.desktop.12a9a775f5c6', 'Cash float'),
              amount: session.openingCents
            },
            {
              label: t('pegolotti.desktop.aa100f54bac7', 'Expected cash'),
              amount: session.expectedCents
            },
            {
              label: t('pegolotti.desktop.9c6283fb2039', 'Counted cash'),
              amount: session.countedCents
            },
            {
              label: t('pegolotti.desktop.6ce710e80f9c', 'Discrepancy'),
              amount: session.varianceCents,
              signed: true
            }
          ]}
        />
        {session.reason && (
          <p>
            {t('pegolotti.desktop.1360812ee914', 'Discrepancy reason ·')} {session.reason}
          </p>
        )}
        <section
          aria-label={t('pegolotti.desktop.e71a49799f08', 'Closing documents')}
          className="space-y-3 border-t border-border pt-3"
        >
          <CashEntries
            title={t('pegolotti.desktop.3d2787e1f8db', 'Cash payments')}
            entries={session.cashPayments}
          />
          <CashEntries
            title={t('pegolotti.desktop.3958a2f28e37', 'Cash refunds')}
            entries={session.cashRefunds}
          />
          <CashEntries
            title={t('pegolotti.desktop.70bd3c7083ec', 'Cash movements')}
            entries={session.cashMovements}
            signed
          />
        </section>
      </CardContent>
    </>
  )
}
