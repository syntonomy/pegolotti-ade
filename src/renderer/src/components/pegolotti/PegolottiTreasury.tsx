import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { PegolottiSaveTreasuryRequest } from '../../../../shared/pegolotti-commercial-modules'
import {
  parsePegolottiTreasuryAmount,
  type PegolottiTreasuryBudgetProposal,
  type PegolottiTreasuryBudgetView
} from '../../../../shared/pegolotti-treasury-budget'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiTreasury({
  view,
  proposal,
  save
}: {
  view: Exclude<PegolottiTreasuryBudgetView, { status: 'unavailable' }>
  proposal?: PegolottiTreasuryBudgetProposal
  save: (input: PegolottiSaveTreasuryRequest) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const treasury = view.status === 'recorded' ? view.budget : null
  const suggested =
    proposal?.profileId === view.profileId && proposal.expectedView === view.version
      ? proposal.patch
      : undefined
  const previousAvailable = treasury?.settings.availableAmount ?? null
  const previousReserve = treasury?.settings.reserveAmount ?? null
  const availableId = useId()
  const reserveId = useId()
  const [available, setAvailable] = useState(
    (suggested?.availableAmount !== undefined
      ? suggested.availableAmount
      : previousAvailable
    )?.toString() ?? ''
  )
  const [reserve, setReserve] = useState(
    (suggested?.reserveAmount ?? previousReserve)?.toString() ?? '0'
  )
  const [reserveEdited, setReserveEdited] = useState(suggested?.reserveAmount !== undefined)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const command = useRef<string | null>(null)
  const availableAmount = parsePegolottiTreasuryAmount(available)
  const reserveAmount = parsePegolottiTreasuryAmount(reserve)
  const availableInvalid = available.trim() !== '' && availableAmount === null
  const changed =
    availableAmount !== previousAvailable ||
    reserveAmount !== (previousReserve ?? 0) ||
    (previousReserve === null && reserveEdited)

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (availableInvalid || reserveAmount === null || reserveAmount < 0 || saving || !changed) {
      return
    }
    if (command.current == null) {
      command.current = createBrowserUuid()
    }
    const commandId = command.current
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await save({
            expectedView: view.version,
            expectedRevision: treasury?.revision ?? 0,
            availableAmount,
            reserveAmount,
            commandId
          })
          toast.success(t('pegolotti.treasury.7b76f43bfe37', 'Saved cash flow'))
        } catch {
          setFailed(true)
        }
      },
      () => {
        setSaving(false)
      }
    )
  }

  return (
    <Card>
      <CardContent>
        <form onSubmit={(event) => void submit(event)} className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold">
              {t('pegolotti.treasury.46b492403b91', 'Restaurant budget')}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t(
                'pegolotti.treasury.c7410b4de1d6',
                'The My Store calculation compares the payment including tax with these available funds while preserving the reserve.'
              )}
            </p>
          </div>
          {proposal &&
            (suggested ? (
              <div className="space-y-2 rounded-md border border-border p-3 text-sm" role="status">
                <p className="font-medium">
                  {t(
                    'pegolotti.treasury.b209df98cc0e',
                    "Check the Cash Flow Agent's proposal before saving."
                  )}
                </p>
                <dl className="grid gap-2 text-muted-foreground sm:grid-cols-2">
                  <div>
                    <dt>{t('pegolotti.treasury.c1cfee8cce2e', 'Saved available funds')}</dt>
                    <dd>{formatSavedBudgetAmount(previousAvailable)}</dd>
                  </div>
                  <div>
                    <dt>{t('pegolotti.treasury.04df301fcd8c', 'Saved reserve')}</dt>
                    <dd>{formatSavedBudgetAmount(previousReserve)}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                {t(
                  'pegolotti.treasury.65bcd4c40080',
                  'The proposal was prepared for another version. Current amounts are shown.'
                )}
              </p>
            ))}
          <div className="grid gap-4 @xl/pego:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={availableId}>
                {t('pegolotti.treasury.105438a2fab6', 'Declared available funds (€ including tax)')}
              </Label>
              <Input
                id={availableId}
                inputMode="decimal"
                value={available}
                placeholder={t('pegolotti.treasury.f59a96466be3', 'Not provided')}
                aria-invalid={availableInvalid || undefined}
                aria-describedby={`${availableId}-detail`}
                disabled={saving}
                onChange={(event) => {
                  setAvailable(event.target.value)
                  command.current = null
                }}
              />
              <p id={`${availableId}-detail`} className="text-xs text-muted-foreground">
                {t(
                  'pegolotti.treasury.d30e2929014a',
                  'Leave this field empty if the amount is unknown. Enter 0 if the budget is zero.'
                )}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor={reserveId}>
                {t('pegolotti.treasury.93a64412ae40', 'Reserve to preserve (€ including tax)')}
              </Label>
              <Input
                id={reserveId}
                inputMode="decimal"
                value={reserve}
                required
                aria-invalid={
                  reserve.trim() !== '' && (reserveAmount === null || reserveAmount < 0)
                    ? true
                    : undefined
                }
                disabled={saving}
                onChange={(event) => {
                  setReserve(event.target.value)
                  setReserveEdited(true)
                  command.current = null
                }}
              />
            </div>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.treasury.032079dc57c7',
                'Saving failed. Try again or refresh the data if it changed.'
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              {treasury
                ? t(
                    'pegolotti.treasury.33fa60084ead',
                    'Local declaration · Version {{value0}}{{value1}}',
                    {
                      value0: treasury.revision,
                      value1: treasury.updatedAt
                        ? ` · ${formatPegolottiDate(treasury.updatedAt)}`
                        : ''
                    }
                  )
                : t('pegolotti.treasury.65c218da8783', 'No budget declared')}
            </p>
            <Button
              type="submit"
              disabled={
                saving ||
                availableInvalid ||
                reserveAmount === null ||
                reserveAmount < 0 ||
                !changed
              }
            >
              {saving
                ? t('pegolotti.treasury.65eb64859ea6', 'Saving…')
                : t('pegolotti.treasury.41c02169d5c5', 'Save amounts')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

const savedBudgetAmount = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 20
})

function formatSavedBudgetAmount(amount: number | null): string {
  return amount === null ? 'Non renseigné' : savedBudgetAmount.format(amount)
}
