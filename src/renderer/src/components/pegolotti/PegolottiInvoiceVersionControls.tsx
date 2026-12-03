import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatPegolottiDate } from './pegolotti-format'
import type { usePegolottiInvoiceVersions } from './use-pegolotti-invoice-versions'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiInvoiceVersionControls({
  versions
}: {
  versions: ReturnType<typeof usePegolottiInvoiceVersions>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const selected = versions.version?.document
  if (!versions.items.length && !versions.pageFailed) {
    return null
  }
  return (
    <div className="shrink-0 space-y-2 border-b border-border px-5 py-2">
      {versions.items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {selected ? (
              <>
                {t('pegolotti.invoices.de23fe63d4af', 'Version collected on')}{' '}
                <time dateTime={selected.observedAt}>
                  {formatPegolottiDate(selected.observedAt)}
                </time>
              </>
            ) : (
              t('pegolotti.invoices.82668e24f0bd', 'Original PDF')
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {(selected || versions.opening) && (
              <Button variant="ghost" size="sm" onClick={versions.openOriginal}>
                {t('pegolotti.invoices.95aa5d672fed', 'Back to original PDF')}
              </Button>
            )}
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  {t('pegolotti.invoices.05d784dc59cd', 'PDF versions')}{' '}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="popover-scroll-content w-72 p-2">
                <ul
                  aria-label={t('pegolotti.invoices.c434b9031971', 'Collected versions')}
                  aria-busy={versions.loadingPage}
                  className="space-y-1"
                >
                  {versions.items.map((item) => (
                    <li key={item.id}>
                      <Button
                        variant={selected?.id === item.id ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-pressed={selected?.id === item.id}
                        className="h-auto w-full justify-start whitespace-normal"
                        onClick={() => {
                          setOpen(false)
                          void versions.openVersion(item)
                        }}
                      >
                        <span className="min-w-0 break-all">
                          {item.number} ·{' '}
                          <time dateTime={item.observedAt}>
                            {formatPegolottiDate(item.observedAt)}
                          </time>
                        </span>
                      </Button>
                    </li>
                  ))}
                </ul>
                {versions.loadMore && !versions.pageFailed && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-1 w-full"
                    disabled={versions.loadingPage}
                    onClick={versions.loadMore}
                  >
                    {versions.loadingPage
                      ? t('pegolotti.invoices.ced51291771e', 'Loading…')
                      : t('pegolotti.invoices.905e66e24c10', 'View more versions')}
                  </Button>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </div>
      )}
      {versions.opening && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoadingSpinner /> {t('pegolotti.invoices.2d80420fb01b', 'Opening version…')}
        </p>
      )}
      {versions.documentFailed && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            'pegolotti.invoices.3d0a98dc7df6',
            'This version of the PDF could not be opened. Try again from the list.'
          )}
        </p>
      )}
      {versions.pageFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t('pegolotti.invoices.bbfb05eb3ceb', 'PDF versions are unavailable.')}
          </p>
          <Button variant="ghost" size="sm" onClick={versions.retryPage}>
            {t('pegolotti.invoices.fb7fd17325f8', 'Retry')}
          </Button>
        </div>
      )}
    </div>
  )
}
