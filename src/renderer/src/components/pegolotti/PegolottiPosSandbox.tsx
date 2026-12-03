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
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiPosSandbox({
  api,
  profileId
}: {
  api: PegolottiPosSandboxApi
  profileId: string
}): React.JSX.Element {
  const t = useTranslate()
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
          {failed
            ? t('pegolotti.desktop.83bd4d69d859', 'Sandbox checkout is unavailable.')
            : t('pegolotti.desktop.c45156114a95', 'Reading sandbox checkout…')}
        </p>
        {failed && (
          <Button type="button" variant="outline" size="sm" onClick={reload}>
            {t('pegolotti.desktop.e18413472589', 'Reread checkout')}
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
    <section
      aria-label={t('pegolotti.desktop.0b8741d8d840', 'Checkout simulation')}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.desktop.1c7fb0f5ca98',
            'Simulated receipts and payments remain on this computer.'
          )}
        </p>
        <Button type="button" onClick={() => setCommand({ kind: 'create-ticket' })}>
          <Plus aria-hidden="true" />{' '}
          {t('pegolotti.desktop.0db92283a419', 'Create a simulated receipt')}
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
            <CardTitle>{t('pegolotti.desktop.2835b396280f', 'Simulated receipts')}</CardTitle>
          </CardHeader>
          {tickets.length === 0 ? (
            <CardContent className="py-3 text-sm text-muted-foreground">
              {t('pegolotti.desktop.354581fbb3f0', 'No simulated receipts.')}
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
                        {item.lines[0]?.name ??
                          t('pegolotti.desktop.e29203b4e021', 'Receipt {{value0}}', {
                            value0: item.number
                          })}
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
                    {t('pegolotti.desktop.59276ac85fdf', 'Simulate a payment')}
                  </Button>
                )}
                {payments.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCommand({ kind: 'refund', ticket })}
                  >
                    {t('pegolotti.desktop.f1a6bb2b3341', 'Simulate a refund')}
                  </Button>
                )}
                {!payments.length && statusAllowsPayment && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setCommand({ kind: 'void', ticket })}
                  >
                    {t('pegolotti.desktop.bef788930dd3', 'Cancel simulated receipt')}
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
              <CardTitle>{t('pegolotti.desktop.f2f51910a56a', 'Simulated sessions')}</CardTitle>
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
                      {item.status === 'open'
                        ? t('pegolotti.desktop.ed5fe27aa72d', 'Open')
                        : t('pegolotti.desktop.27122277282f', 'Closed')}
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
                <CardTitle>
                  {t('pegolotti.desktop.bd16e197df0a', 'Session on')}{' '}
                  {formatPegolottiDate(session.day)}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCommand({ kind: 'move-cash', sessionId: session.id })}
                >
                  {t('pegolotti.desktop.b8543c386ff5', 'Simulate a cash movement')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCommand({ kind: 'close', sessionId: session.id })}
                >
                  {t('pegolotti.desktop.a78eeabe8bc0', 'Close simulated checkout')}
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
