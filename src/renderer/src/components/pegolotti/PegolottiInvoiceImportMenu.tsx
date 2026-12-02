import { ChevronDown, FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'

export function PegolottiInvoiceImportMenu({
  suppliers,
  importing,
  onImport
}: {
  suppliers: readonly { id: PegolottiLiveSupplierId; name: string; disabled: boolean }[]
  importing: boolean
  onImport: (id: PegolottiLiveSupplierId) => void
}): React.JSX.Element | null {
  if (!suppliers.length) {
    return null
  }
  const label = importing ? 'Import en cours…' : 'Importer des PDF'
  const icon = importing ? <LoadingSpinner /> : <FileUp aria-hidden="true" />
  const [onlySupplier] = suppliers
  if (suppliers.length === 1 && onlySupplier) {
    return (
      <Button
        disabled={importing || onlySupplier.disabled}
        onClick={() => onImport(onlySupplier.id)}
      >
        {icon}
        {label}
      </Button>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={importing || suppliers.every(({ disabled }) => disabled)}>
          {icon}
          {label}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {suppliers.map(({ id, name, disabled }) => (
          <DropdownMenuItem key={id} disabled={disabled} onSelect={() => onImport(id)}>
            {name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
