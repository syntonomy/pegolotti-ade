import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function PegolottiCataloguePagination({
  offset,
  pageSize,
  total,
  onPageChange
}: {
  offset: number
  pageSize: number
  total: number
  onPageChange: (offset: number) => void
}): React.JSX.Element | null {
  if (total <= pageSize) {
    return null
  }
  return (
    <nav
      aria-label="Pages du catalogue"
      className="flex items-center justify-between gap-2 border-t border-border px-4 py-2"
    >
      <Button
        variant="outline"
        size="sm"
        disabled={!offset}
        onClick={() => onPageChange(offset - pageSize)}
      >
        <ChevronLeft aria-hidden="true" /> Précédent
      </Button>
      <span className="text-xs text-muted-foreground">
        {offset + 1}–{Math.min(offset + pageSize, total)} sur {total}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={offset + pageSize >= total}
        onClick={() => onPageChange(offset + pageSize)}
      >
        Suivant <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  )
}
