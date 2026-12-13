import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'

/** Shown while a lazily loaded activity panel arrives, so an empty panel never looks broken. */
export function PegolottiPanelLoading(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground" role="status">
      <LoadingSpinner className="size-4" /> {t('pegolotti.panels.loading', 'Loading…')}
    </p>
  )
}
