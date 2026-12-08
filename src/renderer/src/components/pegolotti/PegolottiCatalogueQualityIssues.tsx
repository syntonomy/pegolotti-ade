import { CircleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'

type Issues = PegolottiCatalogueProduct['qualityIssues']

export function PegolottiCatalogueQualityBadge({ issues }: { issues: Issues }) {
  const t = useTranslate()
  return issues?.length ? (
    <Badge variant="warning">
      <CircleAlert aria-hidden="true" />
      {t('pegolotti.catalogueQuality.badge', 'Conflicting information')}
    </Badge>
  ) : null
}

export function PegolottiCatalogueQualityIssues({ issues }: { issues: Issues }) {
  const t = useTranslate()
  if (!issues?.length) {
    return null
  }
  const labels = {
    'pack-quantity-conflict': t(
      'pegolotti.catalogueQuality.packQuantity',
      'Conflicting pack quantities'
    ),
    'unit-price-conflict': t('pegolotti.catalogueQuality.unitPrice', 'Inconsistent unit price')
  }
  return (
    <section className="space-y-2 rounded-md border border-border p-3 text-sm" role="status">
      <p className="flex items-center gap-2 font-medium">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-status-warning-text" />
        {t('pegolotti.catalogueQuality.title', 'Supplier information to verify')}
      </p>
      <ul className="space-y-2">
        {issues.map((issue) => (
          <li key={JSON.stringify(issue)} className="space-y-1">
            <p className="font-medium">{labels[issue.code]}</p>
            <p className="wrap-anywhere text-muted-foreground">
              {issue.sources.map((source) => `${source.name} : ${source.value}`).join(' · ')}
            </p>
            <p className="wrap-anywhere">
              {t('pegolotti.catalogueQuality.calculation', 'Check calculation')} :{' '}
              {issue.calculation}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {t(
          'pegolotti.catalogueQuality.preserved',
          'The supplier values are preserved. Check the pack size or price before ordering.'
        )}
      </p>
    </section>
  )
}

export function PegolottiCatalogueQualityNotice({
  count = 0,
  filtered = false,
  onView
}: {
  count?: number
  filtered?: boolean
  onView: () => void
}) {
  const t = useTranslate()
  if (!count && !filtered) {
    return null
  }
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3 text-sm"
    >
      <div className="min-w-0 space-y-1">
        <p className="flex items-center gap-2 font-medium">
          <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-status-warning-text" />
          {t('pegolotti.catalogueQuality.title', 'Supplier information to verify')}
        </p>
        <p className="text-muted-foreground">
          {t('pegolotti.catalogueQuality.count', 'Affected references: {{count}}', { count })}
        </p>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={onView}>
        {filtered
          ? t('pegolotti.catalogue.609385628a6c', 'View entire catalogue')
          : t('pegolotti.catalogueQuality.view', 'View the references to verify')}
      </Button>
    </div>
  )
}
