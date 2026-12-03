import { ArrowRight, Wallet } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiTreasuryBudgetProposal } from '../../../../../shared/pegolotti-treasury-budget'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
        <h2 className="text-sm font-semibold">
          {t('pegolotti.treasury.47e2b4fdf96b', 'Proposed cash amounts')}
        </h2>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <dl className="space-y-1 text-xs">
          {availableAmount !== undefined && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">
                {t('pegolotti.treasury.666bb6183d10', 'Available including tax')}
              </dt>
              <dd>
                {availableAmount === null
                  ? t('pegolotti.treasury.642493c51578', 'Not provided')
                  : budgetAmount.format(availableAmount)}
              </dd>
            </div>
          )}
          {reserveAmount !== undefined && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">
                {t('pegolotti.treasury.c09c4083c40a', 'Reserve including tax')}
              </dt>
              <dd>{budgetAmount.format(reserveAmount)}</dd>
            </div>
          )}
        </dl>
        <Button
          size="xs"
          variant="outline"
          onClick={() => requestPegolottiNavigation({ destination: 'treasury', proposal: result })}
        >
          {t('pegolotti.treasury.d829f6d58ed2', 'Verify in Cash Flow')}{' '}
          <ArrowRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  )
}
