import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PegolottiDeclaredCommercialConditions } from '../../../../shared/pegolotti-declared-commercial-conditions'
import { formatPegolottiDeclaredAnnualRebate } from './pegolotti-format'
import { PegolottiCommercialEffectDate } from './PegolottiCommercialEffectDate'

export function PegolottiCommercialConditionsProposal({
  proposal,
  scheduled,
  civilDate,
  busy,
  confirming,
  dirty,
  onRefresh,
  onConfirm
}: Pick<PegolottiDeclaredCommercialConditions, 'proposal' | 'scheduled' | 'civilDate'> & {
  busy: boolean
  confirming: boolean
  dirty: boolean
  onRefresh: () => void
  onConfirm: (id: string, effectiveFrom?: string, replacesVersionId?: string) => void
}) {
  const [date, setDate] = useState('')
  const amendment = proposal?.amendment
  const chosenDate = amendment?.effectiveFrom ?? date
  const existing = scheduled?.find((version) => version.effectiveFrom === chosenDate)
  const pastDate = Boolean(chosenDate && civilDate && chosenDate < civilDate)
  return (
    <div className="space-y-2 rounded-md border border-border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">Règles proposées</h3>
          {proposal?.example && <Badge variant="warning">Exemple de test</Badge>}
        </div>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onRefresh}>
          <RefreshCw aria-hidden="true" /> Actualiser
        </Button>
      </div>
      {proposal ? (
        <>
          <p className="whitespace-pre-wrap wrap-anywhere">{proposal.summary}</p>
          <p className="text-sm text-muted-foreground">
            {formatPegolottiDeclaredAnnualRebate(proposal.annualRebate)}
          </p>
          {proposal.paymentDays !== undefined && (
            <p className="text-sm text-muted-foreground">
              Délai de paiement · {proposal.paymentDays} jour(s)
            </p>
          )}
          <PegolottiCommercialEffectDate
            date={chosenDate}
            today={civilDate}
            replacesScheduled={Boolean(existing)}
            fixed={Boolean(amendment)}
            disabled={busy || Boolean(amendment)}
            onChange={setDate}
          />
          {amendment && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>
                Avenant partiel · {amendment.retainedRuleIds.length} règle(s) de l’accord
                conservée(s).
              </p>
              {amendment.clauses.length > 0 && (
                <ul className="list-disc space-y-1 pl-4">
                  {amendment.clauses.map((clause) => (
                    <li key={clause}>
                      <q>{clause}</q>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy || dirty || pastDate}
            onClick={() => onConfirm(proposal.id, chosenDate || undefined, existing?.versionId)}
          >
            {confirming
              ? 'Confirmation…'
              : existing
                ? 'Remplacer les règles prévues'
                : chosenDate && civilDate && chosenDate > civilDate
                  ? 'Programmer ces règles'
                  : 'Confirmer ces règles'}
          </Button>
        </>
      ) : (
        <p className="text-muted-foreground">Aucune proposition pour le texte enregistré.</p>
      )}
    </div>
  )
}
