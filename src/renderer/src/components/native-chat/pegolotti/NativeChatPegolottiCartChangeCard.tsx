import { useRef, useState } from 'react'
import { Check, ShoppingCart } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { pegolottiSupplierName } from '../../../../../shared/pegolotti'
import { usePegolottiSupplierDirectory } from '@/components/pegolotti/use-pegolotti-supplier-directory'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatPegolottiCartChangeCard({
  result,
  confirm
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'cart-change' }>
  confirm: (intentId: string) => Promise<unknown>
}): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<'ready' | 'applying' | 'applied' | 'failed'>('ready')
  const attempted = useRef(false)
  const mounted = useMountedRef()
  const suppliers = usePegolottiSupplierDirectory(window.api?.pegolotti)

  async function apply(): Promise<void> {
    if (attempted.current) {
      return
    }
    attempted.current = true
    setStatus('applying')
    try {
      await confirm(result.intentId)
      if (mounted.current) {
        setStatus('applied')
      }
    } catch {
      if (mounted.current) {
        setStatus('failed')
      }
    }
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3 [.border-b]:pb-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-status-warning-background text-status-warning-foreground">
          <ShoppingCart aria-hidden="true" className="size-4" />
        </span>
        <h2 className="text-sm font-semibold">
          {t('pegolotti.baskets.a6730fb0d84c', 'Cart')}{' '}
          {pegolottiSupplierName(result.supplierId, suppliers)}
        </h2>
      </CardHeader>
      <CardContent className="space-y-3 px-4 py-3">
        <p className="text-sm break-words">{result.label}</p>
        {status === 'ready' || status === 'applying' ? (
          <Button
            type="button"
            size="sm"
            disabled={status === 'applying'}
            onClick={() => void apply()}
          >
            {status === 'applying'
              ? t('pegolotti.baskets.7036d0bacbd7', 'Applying change…')
              : t('pegolotti.baskets.aecd97835fd0', 'Apply to cart')}
          </Button>
        ) : status === 'applied' ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md bg-status-success-background p-2 text-sm text-status-success"
          >
            <Check aria-hidden="true" className="size-4 shrink-0" />
            {t('pegolotti.baskets.ce63d6c9bbe1', 'Cart updated.')}
          </p>
        ) : (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'pegolotti.baskets.e181ed8fda91',
              'The change could not be confirmed. Check the cart before trying again.'
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
