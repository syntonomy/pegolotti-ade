import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useAppStore } from '@/store'
import type { PegolottiBasketCartActivity as CartActivity } from '../../../../../shared/pegolotti-basket-carts'
import { formatPegolottiDate } from '../pegolotti-format'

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
  const { phase, targets, verified, issue, receiptId, observedAt, currentStep } = activity
  return (
    <section
      aria-label="Remplissage des paniers"
      className="space-y-2 rounded-md border border-border p-3 text-sm"
    >
      <div role="status" className="space-y-1">
        <p className="font-medium">{phaseLabels[phase]}</p>
        {phase === 'running' && currentStep && (
          <p className="text-xs text-muted-foreground">
            {currentStep.operation === 'update-cart' ? 'Remplit le panier' : 'Vérifie le panier'}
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
          {formatter.format(verified.length)} sur {formatter.format(targets)} lignes vérifiées
        </p>
        {phase === 'running' && targets > 0 && (
          <Progress
            value={(100 * verified.length) / targets}
            aria-label="Progression du remplissage"
          />
        )}
        {issue && <p className="text-xs text-muted-foreground">{issue}</p>}
      </div>
      {verified.length > 0 && (
        <ul aria-label="Quantités relues" className="max-h-48 divide-y divide-border overflow-auto">
          {verified.map(({ supplierId, supplierProductId, supplierName, name, packs }) => (
            <li
              key={JSON.stringify([supplierId, supplierProductId])}
              className="flex items-start justify-between gap-3 py-1.5"
            >
              <div className="min-w-0">
                <p>{name}</p>
                <p className="text-xs text-muted-foreground">{supplierName}</p>
              </div>
              <p className="shrink-0 text-xs tabular-nums">{formatter.format(packs)} colis</p>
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
          Voir le reçu de la préparation <ArrowRight aria-hidden="true" />
        </Button>
      )}
    </section>
  )
}
