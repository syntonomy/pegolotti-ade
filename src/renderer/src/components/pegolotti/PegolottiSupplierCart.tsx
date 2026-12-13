import { Package, RefreshCw, ShoppingBasket, Trash2 } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import type {
  PegolottiSupplierCart as Cart,
  PegolottiSupplierCheckoutResult
} from '../../../../shared/pegolotti-catalogue'
import { PegolottiCartQuantityControl } from './PegolottiCartQuantityControl'
import { PegolottiQuantityRules } from './PegolottiQuantityRules'
import { PegolottiSupplierCheckoutButton } from './PegolottiSupplierCheckoutButton'
import { PegolottiSupplierOrderConditions } from './PegolottiSupplierOrderConditions'
import { formatPegolottiAmount } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type Line = Cart['lines'][number]
function SupplierCartLine({
  line,
  disabled,
  pending,
  onChange
}: {
  line: Line
  disabled: boolean
  pending: boolean
  onChange: (quantity: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const packaging = [...new Set([line.format, line.packaging, line.unit, line.variant])]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className="space-y-2.5 px-3 py-3">
      <div className="flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Package aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-snug font-medium wrap-anywhere">{line.name}</p>
          <PegolottiQuantityRules minQuantity={line.minQuantity} quantityStep={line.quantityStep} />
          {packaging && (
            <p className="mt-0.5 text-xs text-muted-foreground wrap-anywhere">{packaging}</p>
          )}
        </div>
        {line.amountCents != null && (
          <p className="shrink-0 text-sm font-medium whitespace-nowrap tabular-nums">
            {formatPegolottiAmount(line.amountCents)}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PegolottiCartQuantityControl
          label={line.name}
          quantity={line.quantity}
          minQuantity={line.minQuantity}
          quantityStep={line.quantityStep}
          disabled={disabled}
          pending={pending}
          allowAdd={false}
          onChange={onChange}
        />
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-destructive"
          aria-label={t('pegolotti.suppliers.68a6b774acdd', 'Remove {{value0}} from cart', {
            value0: line.name
          })}
          disabled={disabled}
          onClick={() => onChange(0)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </li>
  )
}

export function PegolottiSupplierCart({
  supplierName,
  cart,
  pending,
  checkingOut,
  pendingLineId,
  error,
  onRefresh,
  onChange,
  checkoutAvailable,
  openCheckout,
  className
}: {
  supplierName: string
  cart: Cart | null
  pending: boolean
  checkingOut: boolean
  pendingLineId?: string
  error: string | null
  onRefresh: () => void
  onChange: (line: Line, quantity: number) => void
  checkoutAvailable: boolean
  openCheckout: () => Promise<PegolottiSupplierCheckoutResult>
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const headingId = useId()

  return (
    <aside aria-labelledby={headingId} className={cn('flex min-h-0 min-w-0 flex-col', className)}>
      <Card size="sm" className="min-h-0 gap-0 overflow-hidden border-border py-0">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
          <div className="min-w-0 space-y-0.5">
            <h2 id={headingId} className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <ShoppingBasket aria-hidden="true" className="size-4 shrink-0" />
              <span className="wrap-anywhere">
                {t('pegolotti.suppliers.b0a62de0adca', 'Cart ·')} {supplierName}
              </span>
            </h2>
            {cart?.fulfillment && (
              <p className="text-xs text-muted-foreground">
                {cart.fulfillment === 'delivery'
                  ? t('pegolotti.catalogue.1fbb01d4b2a4', 'Delivery')
                  : t('pegolotti.catalogue.423d6a94396a', 'Withdrawal')}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('pegolotti.suppliers.b064074e5559', 'Refresh supplier cart')}
            disabled={pending || checkingOut}
            onClick={onRefresh}
          >
            {pending && !pendingLineId ? <LoadingSpinner /> : <RefreshCw aria-hidden="true" />}
          </Button>
        </header>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
          {error && (
            <p role="alert" className="px-3 py-3 text-sm text-destructive">
              {error}
            </p>
          )}
          {cart?.lines.length ? (
            <ul className="divide-y divide-border">
              {cart.lines.map((line) => (
                <SupplierCartLine
                  key={line.id}
                  line={line}
                  disabled={pending || checkingOut}
                  pending={pending && pendingLineId === line.id}
                  onChange={(quantity) => onChange(line, quantity)}
                />
              ))}
            </ul>
          ) : (
            !error && (
              <p role="status" className="px-3 py-4 text-sm text-muted-foreground">
                {pending
                  ? cart
                    ? t('pegolotti.suppliers.59edcb1afe2b', 'Updating cart…')
                    : t('pegolotti.suppliers.e96538a5970c', 'Reading cart…')
                  : cart
                    ? t('pegolotti.suppliers.59063b34a47e', 'The cart is empty.')
                    : t(
                        'pegolotti.suppliers.73d81e35c91e',
                        'The cart will be displayed after it is read.'
                      )}
              </p>
            )
          )}
          {cart?.orderConditions?.length ? (
            <div className="border-t border-border px-3 py-3">
              <PegolottiSupplierOrderConditions conditions={cart.orderConditions} />
            </div>
          ) : null}
        </div>
        {cart?.totalCents != null && (
          <dl className="flex shrink-0 flex-wrap items-baseline justify-between gap-2 border-t border-border px-3 py-2.5 text-sm">
            <dt>{t('pegolotti.suppliers.ff3a266afeb5', 'Supplier total')}</dt>
            <dd className="font-semibold tabular-nums">
              {[formatPegolottiAmount(cart.totalCents), cart.totalTaxBasis]
                .filter(Boolean)
                .join(' ')}
            </dd>
          </dl>
        )}
        {cart && cart.lines.length > 0 && (
          <div className="shrink-0 border-t border-border px-3 py-2.5">
            {checkoutAvailable ? (
              <PegolottiSupplierCheckoutButton
                open={openCheckout}
                disabled={pending || !cart.proof}
                primary
                reviewCart={cart.orderConditions?.some((condition) => condition.blocksCheckout)}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                {t(
                  'pegolotti.suppliers.a2fee71b5794',
                  'Opening payment is unavailable for this supplier.'
                )}
              </p>
            )}
            {checkoutAvailable && !cart.proof && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('pegolotti.suppliers.c69f4f17b425', 'Refresh the cart to proceed to payment.')}
              </p>
            )}
          </div>
        )}
      </Card>
    </aside>
  )
}
