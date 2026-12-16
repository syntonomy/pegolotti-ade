import { ChevronRight, ShoppingCart } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../../../../shared/pegolotti-catalogue'
import type { PegolottiSupplierOrderPreview } from '../../../../../shared/pegolotti-supplier-records'
import { PegolottiCatalogueImage } from '../PegolottiCatalogueImage'
import { PegolottiCataloguePrices } from '../PegolottiCataloguePrices'
import { formatPegolottiAmount, formatPegolottiDate } from '../pegolotti-format'

type ReadImage = NonNullable<Window['api']['pegolotti']>['catalogueProductImage']

export type PegolottiSupplierHomeCart =
  | { state: 'reading' }
  | { state: 'failed'; reason: string }
  | { state: 'read'; cart: PegolottiSupplierCart }

function Section({
  title,
  detail,
  onOpen,
  children
}: {
  title: string
  detail?: string
  onOpen: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-2 px-5 pt-4 pb-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <h3 className="min-w-0 flex-1 text-lg leading-6 font-bold">{title}</h3>
        {detail && <span className="text-[13px] text-muted-foreground">{detail}</span>}
        <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
      </button>
      {children}
    </section>
  )
}

function CartLines({ cart }: { cart: PegolottiSupplierCart }): React.JSX.Element {
  const t = useTranslate()
  if (!cart.lines.length) {
    return (
      <p className="px-5 pb-4 text-sm text-muted-foreground">
        {t('pegolotti.conversations.supplierHome.emptyCart', 'This supplier’s cart is empty.')}
      </p>
    )
  }
  return (
    <>
      <ul className="px-5">
        {cart.lines.map((line) => (
          <li key={line.id} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold wrap-anywhere">{line.name}</span>
              <span className="block text-[12.5px] text-muted-foreground">
                {[`${line.quantity} ×`, line.format ?? line.packaging ?? line.unit]
                  .filter(Boolean)
                  .join(' ')}
              </span>
            </span>
            {line.amountCents != null && (
              <span className="text-sm font-bold whitespace-nowrap tabular-nums">
                {formatPegolottiAmount(line.amountCents)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {cart.totalCents != null && (
        <p className="mx-5 flex items-center justify-between border-t border-border py-3 font-bold">
          <span>
            {t('pegolotti.conversations.supplierHome.total', 'Total')} {cart.totalTaxBasis ?? ''}
          </span>
          <span className="tabular-nums">{formatPegolottiAmount(cart.totalCents)}</span>
        </p>
      )}
    </>
  )
}

/** A supplier's home in its conversation: its cart, a look at its catalogue, its latest orders. */
export function PegolottiSupplierHomeView({
  cart,
  products,
  catalogueTotal,
  orders,
  orderCount,
  readImage,
  onOpenCatalogue,
  onOpenOrders
}: {
  cart: PegolottiSupplierHomeCart | undefined
  products: readonly PegolottiCatalogueProduct[] | undefined
  catalogueTotal: number
  orders: readonly PegolottiSupplierOrderPreview[]
  orderCount: number
  readImage: ReadImage
  onOpenCatalogue: () => void
  onOpenOrders: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const references = (count: number): string =>
    t('pegolotti.conversations.supplierHome.references', '{{count}} references', { count })
  return (
    <div className="@container/home space-y-4">
      {cart && (
        <Section
          title={t('pegolotti.conversations.supplierHome.cart', 'Current cart')}
          detail={cart.state === 'read' ? references(cart.cart.lines.length) : undefined}
          onOpen={onOpenCatalogue}
        >
          {cart.state === 'read' ? (
            <CartLines cart={cart.cart} />
          ) : (
            <p role="status" className="px-5 pb-4 text-sm text-muted-foreground">
              {cart.state === 'reading'
                ? t('pegolotti.conversations.supplierHome.readingCart', 'Reading the cart…')
                : cart.reason}
            </p>
          )}
          {cart.state === 'read' && cart.cart.lines.length > 0 && (
            <div className="px-5 pb-5">
              <button
                type="button"
                onClick={onOpenCatalogue}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[11px] bg-[var(--pegolotti-yellow)] text-sm font-bold text-[var(--pegolotti-ink)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ShoppingCart aria-hidden="true" className="size-4" />
                {t('pegolotti.conversations.supplierHome.openCart', 'View the cart')}
              </button>
            </div>
          )}
        </Section>
      )}
      {products && products.length > 0 && (
        <Section
          title={t('pegolotti.suppliers.573311e313a4', 'Catalogue')}
          detail={references(catalogueTotal)}
          onOpen={onOpenCatalogue}
        >
          <ul className="grid grid-cols-2 gap-3 px-5 pb-5 @md/home:grid-cols-4">
            {products.map((product) => (
              <li key={product.id} className="min-w-0">
                <PegolottiCatalogueImage
                  key={product.imageUrl}
                  product={product}
                  gallery
                  readImage={readImage}
                  className="aspect-square rounded-xl"
                />
                <span className="mt-2 line-clamp-2 block text-[13.5px] leading-[18px] font-bold wrap-anywhere">
                  {product.name}
                </span>
                <span className="mt-1 block text-muted-foreground">
                  <PegolottiCataloguePrices product={product} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {orders.length > 0 && (
        <Section
          title={t('pegolotti.conversations.supplierHome.orders', 'Recent orders')}
          detail={t('pegolotti.conversations.supplierHome.orderCount', '{{count}} orders', {
            count: orderCount
          })}
          onOpen={onOpenOrders}
        >
          <ul className="px-5 pb-3">
            {orders.map((order) => {
              const date = order.orderedOn ?? order.sourceInvoiceIssuedOn
              return (
                <li
                  key={order.id}
                  className="flex items-center gap-3 border-t border-border py-3 first:border-t-0"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold wrap-anywhere">
                      {order.reference
                        ? t(
                            'pegolotti.conversations.supplierHome.orderNumber',
                            'No. {{reference}}',
                            {
                              reference: order.reference
                            }
                          )
                        : t('pegolotti.conversations.supplierHome.order', 'Order')}
                    </span>
                    {date && (
                      <span className="block text-[12.5px] text-muted-foreground">
                        {formatPegolottiDate(date)}
                      </span>
                    )}
                  </span>
                  {order.totalCents != null && (
                    <span className="text-sm font-bold whitespace-nowrap tabular-nums">
                      {formatPegolottiAmount(order.totalCents)}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </Section>
      )}
    </div>
  )
}
