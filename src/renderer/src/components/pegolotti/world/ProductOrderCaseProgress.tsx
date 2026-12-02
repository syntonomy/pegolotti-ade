import type { PegolottiProductOrderCaseProgress } from '../../../../../shared/pegolotti-product-review-activity'
import { PegolottiProductOrderCaseQueue } from '../PegolottiProductOrderCaseQueue'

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
          Dossiers de rapprochement conclus · {number.format(concluded)} sur{' '}
          {number.format(discovered)}
        </p>
      )}
      {caseDetails.length > 0 && <p>{caseDetails.join(' · ')}</p>}
      {knownOrders > 0 && (
        <p>
          Commandes examinées · {number.format(ordersExamined)} sur {number.format(knownOrders)}
        </p>
      )}
      {ordersWaitingForCatalogue > 0 && (
        <p>Commandes en attente de leur catalogue · {number.format(ordersWaitingForCatalogue)}</p>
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
