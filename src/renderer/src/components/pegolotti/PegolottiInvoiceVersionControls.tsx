import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatPegolottiDate } from './pegolotti-format'
import type { usePegolottiInvoiceVersions } from './use-pegolotti-invoice-versions'

export function PegolottiInvoiceVersionControls({
  versions
}: {
  versions: ReturnType<typeof usePegolottiInvoiceVersions>
}): React.JSX.Element | null {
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
                Version relevée le{' '}
                <time dateTime={selected.observedAt}>
                  {formatPegolottiDate(selected.observedAt)}
                </time>
              </>
            ) : (
              'PDF original'
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {(selected || versions.opening) && (
              <Button variant="ghost" size="sm" onClick={versions.openOriginal}>
                Retour au PDF original
              </Button>
            )}
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  Versions du PDF <ChevronDown aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="popover-scroll-content w-72 p-2">
                <ul
                  aria-label="Versions relevées"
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
                    {versions.loadingPage ? 'Chargement…' : 'Voir plus de versions'}
                  </Button>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </div>
      )}
      {versions.opening && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoadingSpinner /> Ouverture de la version…
        </p>
      )}
      {versions.documentFailed && (
        <p role="alert" className="text-sm text-destructive">
          Cette version du PDF n’a pas pu être ouverte. Réessayez depuis la liste.
        </p>
      )}
      {versions.pageFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            Les versions du PDF sont indisponibles.
          </p>
          <Button variant="ghost" size="sm" onClick={versions.retryPage}>
            Réessayer
          </Button>
        </div>
      )}
    </div>
  )
}
