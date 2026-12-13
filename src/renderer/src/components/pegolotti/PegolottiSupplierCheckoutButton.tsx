import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ArrowUpRight } from 'lucide-react'
import { useRef, useState } from 'react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { PegolottiSupplierCheckoutResult } from '../../../../shared/pegolotti-catalogue'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiSupplierCheckoutButton({
  open,
  disabled,
  supplierName,
  primary = false,
  reviewCart = false
}: {
  open: () => Promise<PegolottiSupplierCheckoutResult>
  disabled?: boolean
  supplierName?: string
  primary?: boolean
  reviewCart?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const opening = useRef(false)
  const mounted = useMountedRef()
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<{ error: boolean; label: string }>()
  const loading = useDeferredPending(pending)

  async function continueToCheckout(): Promise<void> {
    if (opening.current || disabled) {
      return
    }
    opening.current = true
    setPending(true)
    setNotice(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          const destination = await open()
          if (mounted.current && destination === 'cart') {
            setNotice({
              error: false,
              label: t(
                'pegolotti.suppliers.checkout.cartOpened',
                'The cart is open on the supplier portal. Check its conditions to continue.'
              )
            })
          }
        } catch (error) {
          if (mounted.current) {
            const detail =
              error instanceof Error &&
              error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
            setNotice({
              error: true,
              label:
                detail ||
                t(
                  'pegolotti.suppliers.checkout.openFailed',
                  'The order could not be opened. Refresh the cart and try again.'
                )
            })
          }
        }
      },
      () => {
        opening.current = false
        if (mounted.current) {
          setPending(false)
        }
      }
    )
  }

  return (
    <div className="min-w-0 space-y-1.5">
      <Button
        type="button"
        size="sm"
        variant={primary ? 'default' : 'outline'}
        className={primary ? 'w-full' : undefined}
        aria-label={
          supplierName
            ? reviewCart
              ? t(
                  'pegolotti.suppliers.checkout.viewCartAt',
                  'View the supplier cart at {{supplier}}',
                  { supplier: supplierName }
                )
              : t(
                  'pegolotti.suppliers.checkout.continueOrderAt',
                  'Continue the order at {{supplier}}',
                  { supplier: supplierName }
                )
            : undefined
        }
        aria-busy={pending}
        disabled={disabled || pending}
        onClick={() => void continueToCheckout()}
      >
        {loading ? <LoadingSpinner /> : <ArrowUpRight aria-hidden="true" />}
        {reviewCart
          ? t('pegolotti.suppliers.checkout.viewCart', 'View the supplier cart')
          : t('pegolotti.suppliers.checkout.continueOrder', 'Continue the order')}
      </Button>
      {notice && (
        <p
          role={notice.error ? 'alert' : 'status'}
          className={notice.error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {notice.label}
        </p>
      )}
    </div>
  )
}
