import { ArrowRight, Wallet } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiTreasuryBudgetProposal } from '../../../../../shared/pegolotti-treasury-budget'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

const budgetAmount = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 6
})

export function NativeChatPegolottiTreasuryCard({
  result
}: {
  result: PegolottiTreasuryBudgetProposal
}): React.JSX.Element | null {
  const current = useAppStore(
    (state) => state.activeOrcaProfileId === result.profileId && !state.orcaProfileSwitching
  )
  const owner = useNativeChatVisualOwner()
  if (!current || owner?.target.kind !== 'local') {
    return null
  }
  const { availableAmount, reserveAmount } = result.patch
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <Wallet aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold">Montants proposés pour la trésorerie</h2>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <dl className="space-y-1 text-xs">
          {availableAmount !== undefined && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">Disponible TTC</dt>
              <dd>
                {availableAmount === null ? 'Non renseigné' : budgetAmount.format(availableAmount)}
              </dd>
            </div>
          )}
          {reserveAmount !== undefined && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">Réserve TTC</dt>
              <dd>{budgetAmount.format(reserveAmount)}</dd>
            </div>
          )}
        </dl>
        <Button
          size="xs"
          variant="outline"
          onClick={() => requestPegolottiNavigation({ destination: 'treasury', proposal: result })}
        >
          Vérifier dans Trésorerie <ArrowRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  )
}
