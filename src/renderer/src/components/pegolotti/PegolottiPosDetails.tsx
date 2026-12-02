import { Badge } from '@/components/ui/badge'
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type {
  PegolottiPosSandboxSession,
  PegolottiPosSandboxSnapshot,
  PegolottiPosSandboxTicket
} from '../../../../shared/pegolotti-pos-sandbox'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'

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
                  ` · Pourboire ${formatPosAmount(entry.tipCents)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Aucun mouvement enregistré.</p>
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
  return (
    <>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Ticket {ticket.number}</CardTitle>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">{posTicketStatuses[ticket.status]}</Badge>
            <Badge variant="secondary">Sandbox</Badge>
          </div>
        </div>
        <CardDescription>
          {dateTime(ticket.occurredAt)} · Simulation locale
          {ticket.channel && ` · ${ticket.channel}`}
          {ticket.service && ` · ${ticket.service}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <MoneyFacts
          rows={[
            { label: 'Total TTC', amount: ticket.ttcCents },
            { label: 'Total HT', amount: ticket.htCents },
            { label: 'TVA', amount: ticket.taxCents },
            { label: 'Remise', amount: ticket.discountCents }
          ]}
        />
        {ticket.voidReason && <p>Motif d’annulation · {ticket.voidReason}</p>}
        <section className="space-y-2">
          <h3 className="font-medium">Lignes du ticket</h3>
          {ticket.lines.length === 0 ? (
            <p className="text-muted-foreground">Aucune ligne enregistrée.</p>
          ) : (
            <div className="scrollbar-sleek overflow-x-auto">
              <table className="w-full text-left" aria-label="Lignes fiscales du ticket">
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
                          ? 'Taux non renseigné'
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
        <CashEntries title="Encaissements" entries={ticket.payments} />
        <CashEntries title="Remboursements" entries={ticket.refunds} />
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
  return (
    <>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Clôture du {formatPegolottiDate(session.day)}</CardTitle>
          <Badge variant="secondary">Sandbox</Badge>
        </div>
        <CardDescription>
          {session.terminal} · {dateTime(session.closedAt)}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">Ouverture · {dateTime(session.openedAt)}</p>
        <MoneyFacts
          rows={[
            { label: 'Fond de caisse', amount: session.openingCents },
            { label: 'Espèces attendues', amount: session.expectedCents },
            { label: 'Espèces comptées', amount: session.countedCents },
            { label: 'Écart', amount: session.varianceCents, signed: true }
          ]}
        />
        {session.reason && <p>Motif de l’écart · {session.reason}</p>}
        <section
          aria-label="Justificatifs de clôture"
          className="space-y-3 border-t border-border pt-3"
        >
          <CashEntries title="Paiements en espèces" entries={session.cashPayments} />
          <CashEntries title="Remboursements en espèces" entries={session.cashRefunds} />
          <CashEntries title="Mouvements d’espèces" entries={session.cashMovements} signed />
        </section>
      </CardContent>
    </>
  )
}
