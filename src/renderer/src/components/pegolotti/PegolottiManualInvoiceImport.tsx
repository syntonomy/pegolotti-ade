import { FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiManualInvoiceImport({
  primary,
  importing,
  disabled,
  onImport
}: {
  primary: boolean
  importing: boolean
  disabled: boolean
  onImport: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      size="sm"
      variant={primary ? 'default' : 'outline'}
      disabled={disabled}
      onClick={onImport}
    >
      {importing ? <LoadingSpinner /> : <FileUp aria-hidden="true" />}
      {importing
        ? t('pegolotti.invoices.76466b85fed9', 'Importing…')
        : t('pegolotti.invoices.5317cc5748b9', 'Import PDFs')}
    </Button>
  )
}
