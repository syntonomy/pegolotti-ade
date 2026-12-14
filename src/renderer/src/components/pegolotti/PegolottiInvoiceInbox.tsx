import { useEffect, useState } from 'react'
import { FolderInput } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiInvoiceInboxApi } from '../../../../shared/pegolotti-invoice-inbox'

export function PegolottiInvoiceInbox({
  api,
  revision,
  size
}: {
  api: PegolottiInvoiceInboxApi
  revision?: number
  size?: React.ComponentProps<typeof Button>['size']
}): React.JSX.Element {
  const t = useTranslate()
  const [unsorted, setUnsorted] = useState(0)
  useEffect(() => {
    let current = true
    const refresh = () =>
      void api.invoiceInbox
        .status()
        .then((status) => {
          if (current) {
            setUnsorted(status.unsorted)
          }
        })
        .catch(() => {})
    refresh()
    const stopListening = api.invoiceInbox.onChange(refresh)
    return () => {
      current = false
      stopListening()
    }
  }, [api, revision])
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size={size}
          onClick={() =>
            void api.invoiceInbox.open().catch(() => {
              toast.error(
                t('pegolotti.invoiceInbox.openFailed', 'The invoice inbox could not be opened.')
              )
            })
          }
        >
          <FolderInput aria-hidden="true" />
          {t('pegolotti.invoiceInbox.open', 'Invoice inbox')}
          {unsorted > 0 && (
            <Badge variant="secondary">
              {t('pegolotti.invoiceInbox.unsorted', '{{count}} to sort', { count: unsorted })}
            </Badge>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {t(
          'pegolotti.invoiceInbox.hint',
          'Save here the invoice PDFs your suppliers email you, by hand or with a mail rule. Pegolotti files each one under the supplier printed on it; the others wait in “À classer”.'
        )}
      </TooltipContent>
    </Tooltip>
  )
}
