import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type {
  PegolottiPosSandboxApi,
  PegolottiPosSandboxSnapshot
} from '../../../../shared/pegolotti-pos-sandbox'
import { formatPegolottiDate } from './pegolotti-format'
import {
  formatPosAmount,
  PegolottiPosClosedSession,
  PegolottiPosTicketDetail,
  posTicketStatuses
} from './PegolottiPosDetails'
import { PegolottiPosSandboxCommand } from './PegolottiPosSandboxCommand'
import type { PosSandboxTarget } from './PegolottiPosSandboxFields'

export function PegolottiPosSandbox({
  api,
  profileId
}: {
  api: PegolottiPosSandboxApi
  profileId: string
}): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<PegolottiPosSandboxSnapshot>()
  const [failed, setFailed] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const [selectedTicket, setSelectedTicket] = useState<string>()
  const [selectedSession, setSelectedSession] = useState<string>()
  const [command, setCommand] = useState<PosSandboxTarget>()
  const [notice, setNotice] = useState<string>()

  useEffect(() => {
    let active = true
    void api.read({ profileId }).then(
      (next) => {
        if (active) {
          setSnapshot(next)
        }
      },
      () => {
        if (active) {
          setFailed(true)
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, profileId, reloadVersion])

  function reload(): void {
    setCommand(undefined)
    setSnapshot(undefined)
    setFailed(false)
    setNotice(undefined)
    setReloadVersion((value) => value + 1)
  }

  function accept(next: PegolottiPosSandboxSnapshot): void {
    if (command?.kind === 'create-ticket') {
      const newest = next.tickets.at(-1)
      setSelectedTicket(newest?.id)
      setSelectedSession(newest?.sessionId)
    }
    setSnapshot(next)
    setNotice(next.duplicate ? 'Opération déjà enregistrée.' : 'Opération simulée enregistrée.')
    setCommand(undefined)
  }

  if (!snapshot) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-sm text-muted-foreground">
          {failed ? 'La caisse sandbox est indisponible.' : 'Lecture de la caisse sandbox…'}
        </p>
        {failed && (
          <Button type="button" variant="outline" size="sm" onClick={reload}>
            Relire la caisse
          </Button>
        )}
      </div>
    )
  }

  const tickets = snapshot.tickets.toReversed()
  const ticket = tickets.find(({ id }) => id === selectedTicket) ?? tickets[0]
  const sessions = snapshot.sessions.toReversed()
  const session = sessions.find(({ id }) => id === selectedSession) ?? sessions[0]
  const payments = ticket ? snapshot.payments.filter(({ ticketId }) => ticketId === ticket.id) : []
  const refunds = ticket ? snapshot.refunds.filter(({ ticketId }) => ticketId === ticket.id) : []
  const statusAllowsPayment = ticket?.status === 'open' || ticket?.status === 'partial'

  return (
    <section aria-label="Simulation de caisse" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Les tickets et règlements simulés restent sur ce poste.
        </p>
        <Button type="button" onClick={() => setCommand({ kind: 'create-ticket' })}>
          <Plus aria-hidden="true" /> Créer un ticket simulé
        </Button>
      </div>
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      <div className="grid items-start gap-4 @xl/pego:grid-cols-[minmax(15rem,2fr)_minmax(0,4fr)]">
        <Card className="min-w-0 gap-0 py-0">
          <CardHeader className="border-b border-border py-3">
            <CardTitle>Tickets simulés</CardTitle>
          </CardHeader>
          {tickets.length === 0 ? (
            <CardContent className="py-3 text-sm text-muted-foreground">
              Aucun ticket simulé.
            </CardContent>
          ) : (
            <ul className="scrollbar-sleek max-h-72 divide-y divide-border overflow-y-auto">
              {tickets.map((item) => (
                <li key={item.id}>
                  <Button
                    variant="ghost"
                    aria-current={item.id === ticket?.id}
                    data-current={item.id === ticket?.id}
                    className="h-auto min-h-11 w-full justify-between gap-3 px-3 py-2 text-left data-[current=true]:bg-accent"
                    onClick={() => {
                      setSelectedTicket(item.id)
                      setSelectedSession(item.sessionId)
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {item.lines[0]?.name ?? `Ticket ${item.number}`}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {formatPegolottiDate(item.date)} · {posTicketStatuses[item.status]}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums">
                      {formatPosAmount(item.ttcCents)}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {ticket && (
          <Card className="min-w-0">
            <PegolottiPosTicketDetail ticket={{ ...ticket, payments, refunds }} />
            {ticket.status !== 'void' && (
              <CardContent className="flex flex-wrap gap-2 border-t border-border pt-3">
                {statusAllowsPayment && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCommand({ kind: 'pay', ticket })}
                  >
                    Simuler un paiement
                  </Button>
                )}
                {payments.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCommand({ kind: 'refund', ticket })}
                  >
                    Simuler un remboursement
                  </Button>
                )}
                {!payments.length && statusAllowsPayment && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setCommand({ kind: 'void', ticket })}
                  >
                    Annuler le ticket simulé
                  </Button>
                )}
              </CardContent>
            )}
          </Card>
        )}
      </div>
      {session && (
        <div className="grid items-start gap-4 @xl/pego:grid-cols-[minmax(15rem,2fr)_minmax(0,4fr)]">
          <Card className="min-w-0 gap-0 py-0">
            <CardHeader className="border-b border-border py-3">
              <CardTitle>Sessions simulées</CardTitle>
            </CardHeader>
            <ul className="scrollbar-sleek max-h-48 divide-y divide-border overflow-y-auto">
              {sessions.map((item) => (
                <li key={item.id}>
                  <Button
                    variant="ghost"
                    aria-current={item.id === session.id}
                    data-current={item.id === session.id}
                    className="h-auto min-h-11 w-full justify-between gap-3 px-3 py-2 text-left data-[current=true]:bg-accent"
                    onClick={() => setSelectedSession(item.id)}
                  >
                    <span>{formatPegolottiDate(item.day)}</span>
                    <span className="text-xs text-muted-foreground">
                      {item.status === 'open' ? 'Ouverte' : 'Clôturée'}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
          {session.status === 'closed' ? (
            <Card className="min-w-0">
              <PegolottiPosClosedSession
                session={{
                  ...session,
                  cashPayments: snapshot.payments.filter(
                    ({ sessionId, method }) => sessionId === session.id && method === 'cash'
                  ),
                  cashRefunds: snapshot.refunds
                    .filter(({ sessionId }) => sessionId === session.id)
                    .flatMap(({ id, at, allocations }) =>
                      allocations
                        .filter(({ method }) => method === 'cash')
                        .map(({ paymentId, amountCents }) => ({
                          id: `${id}/${paymentId}`,
                          at,
                          amountCents
                        }))
                    ),
                  cashMovements: snapshot.movements.filter(
                    ({ sessionId }) => sessionId === session.id
                  )
                }}
              />
            </Card>
          ) : (
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Session du {formatPegolottiDate(session.day)}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCommand({ kind: 'move-cash', sessionId: session.id })}
                >
                  Simuler un mouvement d’espèces
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCommand({ kind: 'close', sessionId: session.id })}
                >
                  Clôturer la caisse simulée
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      )}
      {command && (
        <PegolottiPosSandboxCommand
          target={command}
          profileId={profileId}
          revision={snapshot.revision}
          apply={api.apply}
          close={() => setCommand(undefined)}
          onApplied={accept}
          reload={reload}
        />
      )}
    </section>
  )
}
