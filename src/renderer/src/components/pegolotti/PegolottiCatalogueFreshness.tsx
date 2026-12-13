import { CircleAlert } from 'lucide-react'
import { isPegolottiCatalogueStale } from '../../../../shared/pegolotti-catalogue'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { formatPegolottiDate } from './pegolotti-format'

export function PegolottiCatalogueFreshness({ observedAt }: { observedAt?: string }) {
  const t = useTranslate()
  const now = useNow(60 * 60_000)
  if (!observedAt || !isPegolottiCatalogueStale(observedAt, now)) {
    return null
  }
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-status-warning-text">
      <CircleAlert aria-hidden="true" className="size-4" />
      {t(
        'pegolotti.suppliers.staleCatalogue',
        'Catalogue not read for more than 48 hours, last read on'
      )}{' '}
      <time dateTime={observedAt}>{formatPegolottiDate(observedAt)}</time>
    </p>
  )
}
