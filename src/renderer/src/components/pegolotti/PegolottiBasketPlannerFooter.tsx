import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { PegolottiBasketCartFill } from './PegolottiBasketCartFill'
import { formatPegolottiAmount } from './pegolotti-format'

export function PegolottiBasketPlannerFooter({
  working,
  dirty,
  saving,
  calculating,
  reviewingProposal,
  hasNeeds,
  onSave,
  ...cart
}: Omit<ComponentProps<typeof PegolottiBasketCartFill>, 'children' | 'disabled'> & {
  working: boolean
  dirty: boolean
  saving: boolean
  calculating: boolean
  reviewingProposal: boolean
  hasNeeds: boolean
  onSave: () => void
}) {
  const cash = cart.result?.directCashTtcCents
  const canFill = Boolean(cart.result?.cartPlanId)
  return (
    <PegolottiBasketCartFill {...cart} disabled={working || reviewingProposal}>
      {cash != null && (
        <dl className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <dt className="text-sm font-semibold">Décaissement TTC</dt>
          <dd className="text-sm font-semibold tabular-nums">{formatPegolottiAmount(cash)}</dd>
        </dl>
      )}
      {(dirty || saving) && (
        <Button
          type="button"
          variant={reviewingProposal ? 'default' : 'outline'}
          disabled={working || !dirty}
          className="ml-auto"
          onClick={(event) => {
            if (event.currentTarget.form?.reportValidity()) {
              onSave()
            }
          }}
        >
          {saving && <LoadingSpinner />}
          Enregistrer la préparation
        </Button>
      )}
      <Button
        type="submit"
        className={dirty || saving ? undefined : 'ml-auto'}
        variant={canFill ? 'outline' : 'default'}
        disabled={working || reviewingProposal || !hasNeeds}
      >
        {calculating && <LoadingSpinner />}
        {calculating ? 'Calcul en cours…' : 'Calculer mes paniers'}
      </Button>
    </PegolottiBasketCartFill>
  )
}
