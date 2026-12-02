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

export function PegolottiTreasury({
  view,
  proposal,
  save
}: {
  view: Exclude<PegolottiTreasuryBudgetView, { status: 'unavailable' }>
  proposal?: PegolottiTreasuryBudgetProposal
  save: (input: PegolottiSaveTreasuryRequest) => Promise<void>
}): React.JSX.Element {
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
    command.current ??= createBrowserUuid()
    setSaving(true)
    setFailed(false)
    try {
      await save({
        expectedView: view.version,
        expectedRevision: treasury?.revision ?? 0,
        availableAmount,
        reserveAmount,
        commandId: command.current
      })
      toast.success('Trésorerie enregistrée')
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardContent>
        <form onSubmit={(event) => void submit(event)} className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold">Budget du restaurant</h2>
            <p className="text-sm text-muted-foreground">
              Le calcul de Mon magasin compare le décaissement TTC à ce disponible en préservant la
              réserve.
            </p>
          </div>
          {proposal &&
            (suggested ? (
              <div className="space-y-2 rounded-md border border-border p-3 text-sm" role="status">
                <p className="font-medium">
                  Vérifie la proposition de l’Agent Trésorerie avant d’enregistrer.
                </p>
                <dl className="grid gap-2 text-muted-foreground sm:grid-cols-2">
                  <div>
                    <dt>Disponible enregistré</dt>
                    <dd>{formatSavedBudgetAmount(previousAvailable)}</dd>
                  </div>
                  <div>
                    <dt>Réserve enregistrée</dt>
                    <dd>{formatSavedBudgetAmount(previousReserve)}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                La proposition a été préparée pour une autre version. Les montants courants sont
                affichés.
              </p>
            ))}
          <div className="grid gap-4 @xl/pego:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={availableId}>Disponible déclaré (€ TTC)</Label>
              <Input
                id={availableId}
                inputMode="decimal"
                value={available}
                placeholder="Non renseigné"
                aria-invalid={availableInvalid || undefined}
                aria-describedby={`${availableId}-detail`}
                disabled={saving}
                onChange={(event) => {
                  setAvailable(event.target.value)
                  command.current = null
                }}
              />
              <p id={`${availableId}-detail`} className="text-xs text-muted-foreground">
                Laisse ce champ vide si le montant est inconnu. Saisis 0 si le budget est nul.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor={reserveId}>Réserve à préserver (€ TTC)</Label>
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
              L’enregistrement a échoué. Réessaie ou actualise les données si elles ont changé.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              {treasury
                ? `Déclaration locale · Version ${treasury.revision}${treasury.updatedAt ? ` · ${formatPegolottiDate(treasury.updatedAt)}` : ''}`
                : 'Aucun budget déclaré'}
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
              {saving ? 'Enregistrement…' : 'Enregistrer les montants'}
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
