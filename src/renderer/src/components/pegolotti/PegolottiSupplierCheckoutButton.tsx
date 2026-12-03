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
  primary = false
}: {
  open: () => Promise<PegolottiSupplierCheckoutResult>
  disabled?: boolean
  supplierName?: string
  primary?: boolean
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
                'pegolotti.suppliers.2b764bb64ce9',
                'The cart is open on the supplier portal. Continue checkout in the browser.'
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
              label: detail || 'Impossible d’ouvrir le paiement. Actualise le panier et réessaie.'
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
            ? t('pegolotti.suppliers.f067f74bb369', 'Proceed to payment at {{value0}}', {
                value0: supplierName
              })
            : undefined
        }
        aria-busy={pending}
        disabled={disabled || pending}
        onClick={() => void continueToCheckout()}
      >
        {loading ? <LoadingSpinner /> : <ArrowUpRight aria-hidden="true" />}
        {t('pegolotti.suppliers.84beddeaee34', 'Proceed to payment')}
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
