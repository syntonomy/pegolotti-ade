import { useEffect, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { usePegolottiCommercialAccess } from '@/app-shell/use-pegolotti-commercial-modules'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiBasketReceiptTarget } from '../../../../shared/pegolotti-basket-receipt'
import type {
  PegolottiBasketTreasuryProjection,
  PegolottiTreasuryProjectionView
} from '../../../../shared/pegolotti-treasury-projection'
import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { formatPegolottiDate } from './pegolotti-format'

const euros = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 20
})
const preparationDate = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short'
})

const flowNames = {
  payment: 'Paiement fournisseur',
  deferred_credit: 'Remise différée',
  incremental_rebate: 'Remise de fin d’année'
}

export function PegolottiBasketTreasuryProof({
  target,
  projection,
  onAgentOpened,
  onBudgetOpened,
  allowBudgetNavigation = true
}: {
  target?: PegolottiBasketReceiptTarget
  projection?: PegolottiBasketTreasuryProjection
  onAgentOpened?: () => void
  onBudgetOpened?: () => void
  allowBudgetNavigation?: boolean
}): React.JSX.Element | null {
  const [loaded, setLoaded] = useState<{
    target: PegolottiBasketReceiptTarget
    view: PegolottiTreasuryProjectionView
  }>()
  const read = window.api?.pegolotti?.treasuryProjection
  const prepare = window.api?.pegolotti?.prepareTreasuryAssistant
  useEffect(() => {
    if (!target || !read) {
      return
    }
    let active = true
    void read(target)
      .then((value) => {
        if (active) {
          setLoaded({ target, view: value })
        }
      })
      .catch(() => {
        if (active) {
          setLoaded({ target, view: { status: 'unavailable' } })
        }
      })
    return () => {
      active = false
    }
  }, [read, target])

  const view =
    target &&
    loaded?.target.profileId === target.profileId &&
    loaded.target.receiptId === target.receiptId
      ? loaded.view
      : undefined
  const saved = view?.status !== 'unavailable' ? view : undefined
  const proof = target ? saved?.projection : projection
  const needsBudget = proof?.status === 'not-applied' || proof?.status === 'available-unknown'
  const { treasury: budgetSettingsAvailable } = usePegolottiCommercialAccess(
    Boolean(proof && allowBudgetNavigation)
  )
  if (!target && !proof) {
    return null
  }
  const budget = proof && 'budget' in proof ? proof.budget : null
  const available = budget?.settings.availableAmount
  return (
    <section
      aria-label="Trésorerie du calcul"
      className="space-y-2 rounded-xl border border-border p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Trésorerie du calcul</h3>
        {target && saved && prepare && onAgentOpened && (
          <PegolottiAgentButton
            name="Demander sur ce calcul de trésorerie"
            iconOnly
            prepare={() => prepare(target)}
            draft={{
              text: `Quel est l’impact sur ma trésorerie de la préparation calculée le ${preparationDate.format(new Date(saved.calculatedAt))} ?`,
              context: `Explique la projection de trésorerie du reçu ${target.receiptId}. Indique si elle est actuelle ou historique.`
            }}
            onOpened={onAgentOpened}
          />
        )}
      </div>
      {saved?.status === 'historical' && (
        <p role="status" className="text-muted-foreground">
          Projection historique du {formatPegolottiDate(saved.calculatedAt)}. La préparation ou ses
          données ont changé.
        </p>
      )}
      {!proof && (
        <p role="status" className="text-muted-foreground">
          {target && read && !view
            ? 'Lecture de la projection…'
            : 'Projection indisponible pour ce reçu.'}
        </p>
      )}
      {proof?.status === 'not-applied' && (
        <p className="text-muted-foreground">
          Aucun budget n’était renseigné. Le calcul a été fait sans contrôle de trésorerie.
        </p>
      )}
      {proof?.status === 'available-unknown' && (
        <p className="text-muted-foreground">
          Le disponible était inconnu au moment du calcul. Le respect de la réserve reste à
          vérifier.
        </p>
      )}
      {allowBudgetNavigation && budgetSettingsAvailable && proof && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            const state = useAppStore.getState()
            if (
              !state.orcaProfileSwitching &&
              Boolean(state.activeOrcaProfileId) &&
              (!target || state.activeOrcaProfileId === target.profileId) &&
              requestPegolottiNavigation({ destination: 'treasury' })
            ) {
              onBudgetOpened?.()
            }
          }}
        >
          {needsBudget ? 'Renseigner le disponible' : 'Voir le budget du restaurant'}
        </Button>
      )}
      {proof?.status === 'not-calculated' && (
        <p className="text-muted-foreground">
          {target
            ? 'Le reçu ne contient pas de décaissement vérifié pour cette préparation.'
            : 'Le décaissement n’a pas pu être vérifié pour cette préparation.'}
        </p>
      )}
      {budget && (
        <>
          <p className="text-xs text-muted-foreground">
            {budget.origin === 'declared' ? 'Montant déclaré' : 'Montant du calcul précédent'} ·
            Version {budget.revision}
            {budget.updatedAt && ` · ${formatPegolottiDate(budget.updatedAt)}`}
          </p>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 tabular-nums">
            <dt>Disponible TTC</dt>
            <dd>{available == null ? 'Inconnu' : euros.format(available)}</dd>
            <dt>Réserve TTC</dt>
            <dd>{euros.format(budget.settings.reserveAmount)}</dd>
            {proof?.status === 'checked' && (
              <>
                <dt>Décaissement direct TTC</dt>
                <dd>{euros.format(proof.directCashTtcEur)}</dd>
                <dt>Disponible restant TTC</dt>
                <dd>{euros.format(proof.remainingTtcEur)}</dd>
              </>
            )}
          </dl>
        </>
      )}
      {proof?.status === 'checked' && proof.cashFlowsHt && proof.cashFlowsHt.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">Flux commerciaux projetés HT</summary>
          <ul className="mt-1 space-y-1.5 text-muted-foreground">
            {proof.cashFlowsHt.map((flow, index) => (
              <li key={`${flow.supplierId}:${flow.kind}:${index}`}>
                {pegolottiSupplierName(flow.supplierId)} · {flowNames[flow.kind]} ·{' '}
                {euros.format(flow.amountEur)} ·{' '}
                {flow.date ? formatPegolottiDate(flow.date) : 'Date inconnue'}
                {!flow.certain && ' · Incertain'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
