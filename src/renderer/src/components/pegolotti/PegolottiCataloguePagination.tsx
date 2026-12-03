import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  if (total <= pageSize) {
    return null
  }
  return (
    <nav
      aria-label={t('pegolotti.catalogue.4320fcc5276a', 'Catalogue pages')}
      className="flex items-center justify-between gap-2 border-t border-border px-4 py-2"
    >
      <Button
        variant="outline"
        size="sm"
        disabled={!offset}
        onClick={() => onPageChange(offset - pageSize)}
      >
        <ChevronLeft aria-hidden="true" /> {t('pegolotti.catalogue.6896a3cb3e33', 'Previous')}
      </Button>
      <span className="text-xs text-muted-foreground">
        {offset + 1}–{Math.min(offset + pageSize, total)}{' '}
        {t('pegolotti.catalogue.5647d6ad3964', 'out of')} {total}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={offset + pageSize >= total}
        onClick={() => onPageChange(offset + pageSize)}
      >
        {t('pegolotti.catalogue.5ef56fff2db6', 'Next')} <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  )
}
