import { MoveUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'

export function PegolottiInvoicePdfButton({
  invoiceId,
  accessibilityLabel,
  label = 'PDF',
  openingInvoice,
  onOpenInvoice
}: {
  invoiceId: string
  accessibilityLabel: string
  label?: string
  openingInvoice: string | null
  onOpenInvoice: (id: string) => void
}): React.JSX.Element {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={accessibilityLabel}
      aria-disabled={openingInvoice !== null}
      onClick={openingInvoice === null ? () => onOpenInvoice(invoiceId) : undefined}
    >
      {openingInvoice === invoiceId ? <LoadingSpinner /> : <MoveUpRight aria-hidden="true" />}
      {label}
    </Button>
  )
}
