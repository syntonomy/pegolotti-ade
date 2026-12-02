import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import { restaurantUnitLabels } from '@/components/pegolotti/PegolottiStoreSelect'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

export function NativeChatPegolottiStocksCard({
  result
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'stock-item' | 'stock-correction-proposal' }>
}): React.JSX.Element | null {
  const visible = useAppStore(
    ({ activeOrcaProfileId, orcaProfileSwitching }) =>
      !orcaProfileSwitching && activeOrcaProfileId === result.profileId
  )
  const owner = useNativeChatVisualOwner()
  if (!visible) {
    return null
  }
  if (result.kind === 'stock-correction-proposal') {
    return owner?.target.kind === 'local' ? (
      <Card className="gap-0 border-border py-0 shadow-none">
        <CardContent className="space-y-2 px-4 py-3">
          <h2 className="text-sm font-semibold wrap-anywhere">
            Correction proposée · {result.name}
          </h2>
          <p className="text-sm">
            {result.quantity > 0 ? '+' : ''}
            {result.quantity.toLocaleString('fr-FR', { maximumFractionDigits: 6 })}{' '}
            {restaurantUnitLabels[result.unit]} · {result.reason}
          </p>
          <Button
            variant="outline"
            size="xs"
            onClick={() =>
              requestPegolottiNavigation({ destination: 'stocks', correction: result })
            }
          >
            Vérifier dans Stocks <ArrowRight aria-hidden="true" />
          </Button>
        </CardContent>
      </Card>
    ) : null
  }
  const { balance, name, observedAt, productId, profileId, unit } = result
  const quantity =
    balance.status === 'known'
      ? `${balance.quantity.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} ${restaurantUnitLabels[unit]}`
      : balance.status === 'invalid_balance'
        ? 'Solde à vérifier'
        : 'Inventaire manquant'

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="min-w-0 text-sm font-semibold wrap-anywhere">{name}</h2>
          <p className="text-sm font-medium tabular-nums">{quantity}</p>
        </div>
        <p className="text-xs text-muted-foreground">
          Registre du magasin
          {observedAt && (
            <>
              {' · Dernier inventaire le '}
              <time dateTime={observedAt}>{formatPegolottiDate(observedAt)}</time>
            </>
          )}
        </p>
        <Button
          variant="outline"
          size="xs"
          onClick={() =>
            requestPegolottiNavigation({ destination: 'store', focus: { profileId, productId } })
          }
        >
          Ouvrir dans Mon magasin <ArrowRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  )
}
