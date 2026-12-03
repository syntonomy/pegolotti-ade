import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { ArrowRight, ShoppingBasket } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { PegolottiBasketCartFill } from '@/components/pegolotti/PegolottiBasketCartFill'
import type { PegolottiPreparedCheckoutApi } from '@/components/pegolotti/PegolottiPreparedCheckoutActions'
import { formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type { PegolottiBasketReceiptCard } from '../../../../../shared/pegolotti-basket-receipt'
import type { PegolottiBasketDraftChange } from '../../../../../shared/pegolotti-basket-draft-edit'
import type {
  PegolottiBasketCartReview,
  PegolottiBasketDraftState
} from '../../../../../shared/pegolotti-basket-carts'
import { restaurantUnitLabels } from '@/components/pegolotti/PegolottiStoreSelect'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

type BasketActions = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'basketReceipt' | 'previewBasketCarts' | 'applyBasketCarts'
> &
  PegolottiPreparedCheckoutApi
type CartResume = NonNullable<PegolottiBasketDraftState['cartResume']>

function NativeChatPegolottiBasketConfirmation({
  receipt,
  api
}: {
  receipt: PegolottiBasketReceiptCard
  api: BasketActions
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [prepared, setPrepared] = useState<{
    resume: CartResume
    review?: PegolottiBasketCartReview
  }>()
  const mounted = useMountedRef()
  const { profileId, receiptId } = receipt

  function isCurrent(): boolean {
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    return mounted.current && activeOrcaProfileId === profileId && !orcaProfileSwitching
  }

  function requireCurrent(): void {
    if (!isCurrent()) {
      throw new Error('Le profil de cette préparation a changé.')
    }
  }

  async function openReview(): Promise<void> {
    if (busy || !isCurrent()) {
      return
    }
    setBusy(true)
    setError(undefined)
    return await finishPegolottiAction(
      async () => {
        try {
          const result = await api.basketReceipt({ profileId, receiptId })
          if (!isCurrent()) {
            return
          }
          if (result.status !== 'matched' || !result.cartResume) {
            setError('Ce calcul ne permet plus de remplir les paniers. Demande un nouveau calcul.')
            return
          }
          const resume = result.cartResume
          const planId = resume.result.cartPlanId
          const review =
            planId && resume.application?.status !== 'completed'
              ? await api.previewBasketCarts({ profileId, planId })
              : undefined
          if (isCurrent()) {
            setPrepared({ resume, review })
          }
        } catch {
          if (isCurrent()) {
            setError('La lecture des paniers a échoué. Tu peux réessayer.')
          }
        }
      },
      () => {
        if (isCurrent()) {
          setBusy(false)
        }
      }
    )
  }

  if (prepared) {
    const { resume, review } = prepared
    return (
      <PegolottiBasketCartFill
        className="rounded-b-xl px-4 py-3"
        profileId={profileId}
        result={resume.result}
        disabled={false}
        initialApplication={resume.application}
        initialReview={review}
        expired={!resume.result.cartPlanId}
        checkoutApi={api}
        preview={async (scope) => {
          requireCurrent()
          return api.previewBasketCarts(scope)
        }}
        apply={async (scope) => {
          requireCurrent()
          return api.applyBasketCarts(scope)
        }}
      />
    )
  }

  return (
    <CardContent className="space-y-2 px-4 pb-3">
      <Button type="button" size="sm" disabled={busy} onClick={() => void openReview()}>
        {busy ? <LoadingSpinner /> : <ShoppingBasket aria-hidden="true" />}
        {busy
          ? t('pegolotti.baskets.91e7e2b8895a', 'Reading carts…')
          : t('pegolotti.baskets.ae4a94beebe2', 'Verify carts')}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </CardContent>
  )
}

export function NativeChatPegolottiBasketCard({
  result,
  api
}: {
  result: PegolottiBasketReceiptCard | PegolottiBasketDraftChange
  api: BasketActions
}): React.JSX.Element {
  const t = useTranslate()
  const { profileId } = result
  const receipt = result.kind === 'basket-receipt'
  const owner = useNativeChatVisualOwner()
  const current = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <ShoppingBasket aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold">
          {receipt
            ? t('pegolotti.baskets.2e41b223bf8d', 'Purchasing Agent result')
            : t('pegolotti.baskets.5187ff1bce77', 'Proposed change')}
        </h2>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="text-xs text-muted-foreground">
          {receipt
            ? formatPegolottiDate(result.calculatedAt)
            : `${result.productName} · ${result.previousQuantity.toLocaleString('fr-FR')} → ${result.quantity.toLocaleString('fr-FR')} ${restaurantUnitLabels[result.unit]}`}
        </p>
        {current && (receipt || owner?.target.kind === 'local') && (
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              requestPegolottiNavigation({
                destination: 'preparation',
                ...(receipt
                  ? { basketReceipt: { profileId, receiptId: result.receiptId } }
                  : { basketDraftChange: result })
              })
            }
          >
            {receipt
              ? t('pegolotti.baskets.b7fb662838be', 'Open order preparation')
              : t('pegolotti.baskets.f87bcefde681', 'Verify proposal')}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </CardContent>
      {receipt &&
        current &&
        owner?.target.kind === 'local' &&
        typeof api.basketReceipt === 'function' &&
        typeof api.previewBasketCarts === 'function' &&
        typeof api.applyBasketCarts === 'function' && (
          <NativeChatPegolottiBasketConfirmation
            key={JSON.stringify([owner.sessionId, profileId, result.receiptId])}
            receipt={result}
            api={api}
          />
        )}
    </Card>
  )
}
