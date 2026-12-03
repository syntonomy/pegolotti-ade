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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
      aria-label={t('pegolotti.treasury.7cdb67539ba3', 'Calculation cash flow')}
      className="space-y-2 rounded-xl border border-border p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {t('pegolotti.treasury.7cdb67539ba3', 'Calculation cash flow')}
        </h3>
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
          {t('pegolotti.treasury.4a71924187bc', 'Historical projection from')}{' '}
          {formatPegolottiDate(saved.calculatedAt)}
          {t('pegolotti.treasury.a3d832d2a4af', '. The order preparation or its data has changed.')}
        </p>
      )}
      {!proof && (
        <p role="status" className="text-muted-foreground">
          {target && read && !view
            ? t('pegolotti.treasury.ffcb5ab78a35', 'Reading projection…')
            : t('pegolotti.treasury.f08c1d00a801', 'Projection unavailable for this receipt.')}
        </p>
      )}
      {proof?.status === 'not-applied' && (
        <p className="text-muted-foreground">
          {t(
            'pegolotti.treasury.8e8955f14622',
            'No budget was provided. The calculation did not check available funds.'
          )}
        </p>
      )}
      {proof?.status === 'available-unknown' && (
        <p className="text-muted-foreground">
          {t(
            'pegolotti.treasury.dde249aaa3b7',
            'Available funds were unknown when calculated. The reserve still needs verification.'
          )}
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
          {needsBudget
            ? t('pegolotti.treasury.a5a2a3580711', 'Enter available funds')
            : t('pegolotti.treasury.9aa408c47597', 'View restaurant budget')}
        </Button>
      )}
      {proof?.status === 'not-calculated' && (
        <p className="text-muted-foreground">
          {target
            ? t(
                'pegolotti.treasury.2bc5d173974c',
                'The receipt does not contain a verified payment for this order preparation.'
              )
            : t(
                'pegolotti.treasury.793c87f0c31f',
                'The payment could not be verified for this order preparation.'
              )}
        </p>
      )}
      {budget && (
        <>
          <p className="text-xs text-muted-foreground">
            {budget.origin === 'declared'
              ? t('pegolotti.treasury.5aa48a847ba0', 'Declared amount')
              : t('pegolotti.treasury.e998e0df3261', 'Previous calculation amount')}{' '}
            {t('pegolotti.treasury.dd16156d781c', '· Version')} {budget.revision}
            {budget.updatedAt && ` · ${formatPegolottiDate(budget.updatedAt)}`}
          </p>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 tabular-nums">
            <dt>{t('pegolotti.treasury.1d4ae30ff0cc', 'Available including tax')}</dt>
            <dd>
              {available == null
                ? t('pegolotti.treasury.6cef7bf98d88', 'Unknown')
                : euros.format(available)}
            </dd>
            <dt>{t('pegolotti.treasury.47138bd98be7', 'Reserve including tax')}</dt>
            <dd>{euros.format(budget.settings.reserveAmount)}</dd>
            {proof?.status === 'checked' && (
              <>
                <dt>{t('pegolotti.treasury.54481baefa6a', 'Direct payment including tax')}</dt>
                <dd>{euros.format(proof.directCashTtcEur)}</dd>
                <dt>
                  {t('pegolotti.treasury.7846dc9a1bc3', 'Remaining available funds including tax')}
                </dt>
                <dd>{euros.format(proof.remainingTtcEur)}</dd>
              </>
            )}
          </dl>
        </>
      )}
      {proof?.status === 'checked' && proof.cashFlowsHt && proof.cashFlowsHt.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">
            {t('pegolotti.treasury.5a8ad187b8bf', 'Projected commercial flows excluding tax')}
          </summary>
          <ul className="mt-1 space-y-1.5 text-muted-foreground">
            {proof.cashFlowsHt.map((flow, index) => (
              <li key={`${flow.supplierId}:${flow.kind}:${index}`}>
                {pegolottiSupplierName(flow.supplierId)} · {flowNames[flow.kind]} ·{' '}
                {euros.format(flow.amountEur)} ·{' '}
                {flow.date
                  ? formatPegolottiDate(flow.date)
                  : t('pegolotti.treasury.1c3f1a224be7', 'Unknown date')}
                {!flow.certain && t('pegolotti.treasury.75a4dad3b64e', ' · Uncertain')}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
