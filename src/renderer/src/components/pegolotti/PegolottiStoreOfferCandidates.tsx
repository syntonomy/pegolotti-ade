import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { formatPegolottiAmount } from './pegolotti-format'

export function PegolottiStoreOfferCandidates({
  products,
  total,
  selectedId,
  offset,
  pageSize,
  onSelect,
  onPage
}: {
  products: readonly PegolottiCatalogueProduct[]
  total: number
  selectedId?: string
  offset: number
  pageSize: number
  onSelect: (product: PegolottiCatalogueProduct) => void
  onPage: (offset: number) => void
}) {
  const t = useTranslate()
  return (
    <>
      <ul className="scrollbar-sleek max-h-48 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {products.map((candidate) => (
          <li key={candidate.id}>
            <Button
              variant="ghost"
              className="h-auto w-full justify-start px-3 py-2 text-start whitespace-normal aria-pressed:bg-primary/10"
              aria-pressed={candidate.id === selectedId}
              onClick={() => onSelect(candidate)}
            >
              <span className="min-w-0">
                <span className="block">{candidate.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {[
                    candidate.reference,
                    candidate.packaging,
                    candidate.amountCents == null
                      ? null
                      : formatPegolottiAmount(candidate.amountCents)
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
            </Button>
          </li>
        ))}
        {products.length === 0 && (
          <li className="p-3 text-sm text-muted-foreground">
            {t('pegolotti.desktop.fbc1b0af6011', 'No references in the local catalogue.')}
          </li>
        )}
      </ul>
      {total > pageSize && (
        <div className="flex justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={offset === 0}
            onClick={() => onPage(offset - pageSize)}
          >
            {t('pegolotti.desktop.e1121be7631f', 'Previous')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={offset + pageSize >= total}
            onClick={() => onPage(offset + pageSize)}
          >
            {t('pegolotti.desktop.8583516bedfb', 'Next')}
          </Button>
        </div>
      )}
    </>
  )
}
