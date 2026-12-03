import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PegolottiSupplierWork } from '../../../../../shared/pegolotti-supplier-collection-activity'
import { formatPegolottiDate, formatPegolottiPromotionCheck } from '../pegolotti-format'
import { openSupplierWork, supplierWorkLabel, supplierWorkPhase } from './world-supplier-work'
import { useTranslate } from '@/i18n/use-translate'

const formatter = new Intl.NumberFormat('fr-FR')

function progressLabel(progress: NonNullable<PegolottiSupplierWork['progress']>): string {
  const { count, total, unit } = progress
  const amount =
    total === null
      ? formatter.format(count)
      : `${formatter.format(count)} sur ${formatter.format(total)}`
  if (unit === 'pdf') {
    return `${amount} PDF enregistrés`
  }
  return `${amount} ${count === 1 && total === null ? 'référence examinée' : 'références examinées'}`
}

export function PegolottiSupplierCollectionActivity({
  profileId,
  work,
  onOpened
}: {
  profileId: string
  work: readonly PegolottiSupplierWork[]
  onOpened?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ul
      aria-label={t('pegolotti.suppliers.42d2de253901', 'Supplier collections')}
      className="space-y-2"
    >
      {work.map((item) => {
        const title = supplierWorkLabel(item)
        return (
          <li
            key={item.key}
            className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-md border border-border px-2 py-1.5 text-xs"
          >
            <div>
              <p className="font-medium text-foreground">{title}</p>
              <p className="text-muted-foreground">
                {item.promotionCheck
                  ? formatPegolottiPromotionCheck(item.promotionCheck)
                  : supplierWorkPhase(item)}
              </p>
              {!item.promotionCheck && Number.isFinite(item.observedAt) && (
                <p className="text-muted-foreground">
                  {formatPegolottiDate(new Date(item.observedAt!).toISOString())}
                </p>
              )}
              {item.progress && (
                <p className="text-muted-foreground">{progressLabel(item.progress)}</p>
              )}
              {item.nextRunAt && (
                <p className="text-muted-foreground">
                  {t('pegolotti.suppliers.bdc579663a59', 'Next run on')}{' '}
                  {formatPegolottiDate(item.nextRunAt)}
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={t('pegolotti.suppliers.cebb27b6c68a', 'Open · {{value0}}', {
                value0: title
              })}
              onClick={() => void openSupplierWork(profileId, item, onOpened)}
            >
              {t('pegolotti.suppliers.f3e418b8fea7', 'Open')} <ArrowRight aria-hidden="true" />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
