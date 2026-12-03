import type { PegolottiProductOrderCaseProgress } from '../../../../../shared/pegolotti-product-review-activity'
import { PegolottiProductOrderCaseQueue } from '../PegolottiProductOrderCaseQueue'
import { useTranslate } from '@/i18n/use-translate'

const number = new Intl.NumberFormat('fr-FR')

export function ProductOrderCaseProgress({
  progress,
  profileId,
  onOpened
}: {
  progress: PegolottiProductOrderCaseProgress
  profileId: string
  onOpened?: () => void
}) {
  const t = useTranslate()
  const {
    ordersExamined,
    ordersToCheck,
    ordersWaitingForCatalogue,
    discovered,
    assigned,
    retrying = 0,
    concluded,
    incomplete
  } = progress
  const knownOrders = ordersExamined + ordersToCheck + ordersWaitingForCatalogue
  const pendingCases = discovered - assigned - concluded - incomplete
  const firstReview = assigned - retrying
  const caseDetails = [
    pendingCases > 0 && `${number.format(pendingCases)} à traiter`,
    firstReview > 0 && `${number.format(firstReview)} confié${firstReview === 1 ? '' : 's'}`,
    retrying > 0 && `${number.format(retrying)} relance${retrying === 1 ? '' : 's'} en cours`,
    incomplete > 0 && `${number.format(incomplete)} sans conclusion`
  ].filter(Boolean)
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      {discovered > 0 && (
        <p>
          {t('pegolotti.orders.a2d6b0e46da6', 'Completed matching cases ·')}{' '}
          {number.format(concluded)} {t('pegolotti.orders.2ed8d8f92615', 'out of')}{' '}
          {number.format(discovered)}
        </p>
      )}
      {caseDetails.length > 0 && <p>{caseDetails.join(' · ')}</p>}
      {knownOrders > 0 && (
        <p>
          {t('pegolotti.orders.1a4f8673d75d', 'Reviewed orders ·')} {number.format(ordersExamined)}{' '}
          {t('pegolotti.orders.2ed8d8f92615', 'out of')} {number.format(knownOrders)}
        </p>
      )}
      {ordersWaitingForCatalogue > 0 && (
        <p>
          {t('pegolotti.orders.303ccd7bfdb3', 'Orders awaiting their catalogue ·')}{' '}
          {number.format(ordersWaitingForCatalogue)}
        </p>
      )}
      {incomplete > 0 && (
        <PegolottiProductOrderCaseQueue
          profileId={profileId}
          onExamOpened={onOpened}
          onOrderOpened={onOpened}
        />
      )}
    </div>
  )
}
