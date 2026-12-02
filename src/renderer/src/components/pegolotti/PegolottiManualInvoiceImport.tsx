import { FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'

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
  return (
    <Button
      size="sm"
      variant={primary ? 'default' : 'outline'}
      disabled={disabled}
      onClick={onImport}
    >
      {importing ? <LoadingSpinner /> : <FileUp aria-hidden="true" />}
      {importing ? 'Import en cours…' : 'Importer des PDF'}
    </Button>
  )
}
