import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useAppStore } from '@/store'
import type { PegolottiBasketCartActivity as CartActivity } from '../../../../../shared/pegolotti-basket-carts'
import { formatPegolottiDate } from '../pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

const phaseLabels: Record<CartActivity['phase'], string> = {
  running: 'Remplissage en cours',
  completed: 'Remplissage terminé',
  blocked: 'Remplissage à vérifier',
  partial: 'Remplissage partiel'
}

const formatter = new Intl.NumberFormat('fr-FR')

export function PegolottiBasketCartActivity({
  activity,
  profileId
}: {
  activity: CartActivity
  profileId: string
}): React.JSX.Element {
  const t = useTranslate()
  const { phase, targets, verified, issue, receiptId, observedAt, currentStep } = activity
  return (
    <section
      aria-label={t('pegolotti.baskets.14de298caa57', 'Cart filling')}
      className="space-y-2 rounded-md border border-border p-3 text-sm"
    >
      <div role="status" className="space-y-1">
        <p className="font-medium">{phaseLabels[phase]}</p>
        {phase === 'running' && currentStep && (
          <p className="text-xs text-muted-foreground">
            {currentStep.operation === 'update-cart'
              ? t('pegolotti.baskets.a631cc44b769', 'Fills the cart')
              : t('pegolotti.baskets.a44b63eb1932', 'Checks the cart')}
            {' · '}
            {currentStep.supplierName}
            {currentStep.productName && ` · ${currentStep.productName}`}
          </p>
        )}
        {observedAt !== undefined && (
          <p className="text-xs text-muted-foreground">
            {formatPegolottiDate(new Date(observedAt).toISOString())}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {formatter.format(verified.length)} {t('pegolotti.baskets.960d7d8a90a1', 'out of')}{' '}
          {formatter.format(targets)} {t('pegolotti.baskets.e9f653f9aff1', 'verified lines')}
        </p>
        {phase === 'running' && targets > 0 && (
          <Progress
            value={(100 * verified.length) / targets}
            aria-label={t('pegolotti.baskets.9f5da5017e28', 'Filling progress')}
          />
        )}
        {issue && <p className="text-xs text-muted-foreground">{issue}</p>}
      </div>
      {verified.length > 0 && (
        <ul
          aria-label={t('pegolotti.baskets.2aff05552ba6', 'Reviewed quantities')}
          className="scrollbar-sleek max-h-48 divide-y divide-border overflow-auto"
        >
          {verified.map(({ supplierId, supplierProductId, supplierName, name, packs }) => (
            <li
              key={JSON.stringify([supplierId, supplierProductId])}
              className="flex items-start justify-between gap-3 py-1.5"
            >
              <div className="min-w-0">
                <p>{name}</p>
                <p className="text-xs text-muted-foreground">{supplierName}</p>
              </div>
              <p className="shrink-0 text-xs tabular-nums">
                {formatter.format(packs)} {t('pegolotti.baskets.0d7e690c9dd7', 'packages')}
              </p>
            </li>
          ))}
        </ul>
      )}
      {receiptId && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            const state = useAppStore.getState()
            if (state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching) {
              requestPegolottiNavigation({
                destination: 'store',
                basketReceipt: { profileId, receiptId }
              })
            }
          }}
        >
          {t('pegolotti.baskets.eef2a6309944', 'View order preparation receipt')}{' '}
          <ArrowRight aria-hidden="true" />
        </Button>
      )}
    </section>
  )
}
