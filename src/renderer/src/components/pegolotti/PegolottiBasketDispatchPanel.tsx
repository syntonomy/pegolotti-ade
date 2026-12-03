import { ArrowLeft, ShoppingBasket } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketReceiptRead } from '../../../../shared/pegolotti-basket-receipt'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiPageHeader } from './PegolottiPageHeader'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiBasketPreparationHeader({
  onBack,
  working,
  prepareAgent,
  onOpenChat
}: {
  onBack?: () => void
  working: boolean
  prepareAgent?: ComponentProps<typeof PegolottiAgentButton>['prepare']
  onOpenChat?: () => void
}) {
  const t = useTranslate()
  return (
    <PegolottiPageHeader
      title={t('pegolotti.baskets.09a13a98b3d9', 'Order preparation')}
      icon={ShoppingBasket}
    >
      {onBack && (
        <Button type="button" size="sm" variant="ghost" disabled={working} onClick={onBack}>
          <ArrowLeft aria-hidden="true" /> {t('pegolotti.baskets.85dfda0ca425', 'My Store')}
        </Button>
      )}
      {prepareAgent && onOpenChat && (
        <PegolottiAgentButton
          name="Agent Achats"
          role="purchasing"
          prepare={prepareAgent}
          onOpened={onOpenChat}
        />
      )}
    </PegolottiPageHeader>
  )
}

export function PegolottiBasketLoadNotice({
  failed,
  onRetry
}: {
  failed: boolean
  onRetry: () => void
}) {
  const t = useTranslate()
  return (
    <div className="flex items-center gap-3 px-5 py-4 text-sm text-muted-foreground">
      <p role={failed ? 'alert' : 'status'}>
        {failed
          ? t('pegolotti.baskets.845a2ec647d7', 'The draft is unavailable.')
          : t('pegolotti.baskets.60a37f780959', 'Loading draft…')}
      </p>
      {failed && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t('pegolotti.baskets.8b81c64ba00f', 'Retry')}
        </Button>
      )}
    </div>
  )
}

export function PegolottiBasketDispatchPanel({
  receipt,
  result,
  calculating,
  error,
  saved,
  assistant,
  children
}: {
  receipt?: PegolottiBasketReceiptRead
  result: PegolottiBasketResult | null
  calculating: boolean
  error?: string
  saved: boolean
  assistant?: ReactNode
  children?: ReactNode
}) {
  const t = useTranslate()
  const receiptNotice =
    receipt && (receipt.status !== 'matched' || result === receipt.receipt.result)
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <h2
        id="pegolotti-basket-dispatch"
        className="border-b border-border px-4 py-3 text-base font-semibold"
      >
        {t('pegolotti.baskets.3946142e4cbd', 'Allocation by supplier')}
      </h2>
      {receipt && receiptNotice && (
        <p role="status" className="border-b border-border px-4 py-3 text-sm text-muted-foreground">
          {receipt.status === 'matched'
            ? t(
                'pegolotti.baskets.565d011f9351',
                "Purchasing Agent calculation from {{value0}}. Recalculate to confirm today's terms.",
                { value0: formatPegolottiDate(receipt.receipt.calculatedAt) }
              )
            : receipt.status === 'draft-changed'
              ? t(
                  'pegolotti.baskets.26f2d073091f',
                  'Order preparation changed since this calculation. Here is the current draft.'
                )
              : t(
                  'pegolotti.baskets.3ff322ee4c40',
                  'This result is unavailable. Here is the current draft.'
                )}
        </p>
      )}
      {result && children}
      {!result && !error && (
        <p role="status" className="flex items-start gap-2.5 p-4 text-sm text-muted-foreground">
          {calculating && <LoadingSpinner className="size-4" />}
          {calculating
            ? t('pegolotti.baskets.9a0bc71a8c2c', 'Reading offers and calculating carts…')
            : t(
                'pegolotti.baskets.1f1b70cc8737',
                'Calculate the allocation to see the proposed suppliers.'
              )}
        </p>
      )}
      {error && (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="px-4 pb-3 text-sm text-muted-foreground">
          {t('pegolotti.baskets.527ecb1f2919', 'Order preparation saved.')}
        </p>
      )}
      {assistant && <div className="border-t border-border px-4 py-3">{assistant}</div>}
    </div>
  )
}
