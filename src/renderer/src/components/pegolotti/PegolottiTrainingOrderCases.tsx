import { useTranslate } from '@/i18n/use-translate'
import { PegolottiProductOrderCaseQueue } from './PegolottiProductOrderCaseQueue'

/** The order matches still open in the Training activity card, with the ones waiting over a day. */
export function PegolottiTrainingOrderCases({
  profileId,
  incomplete,
  waitingOverADay
}: {
  profileId: string | null | undefined
  incomplete: number
  waitingOverADay: number | undefined
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {Boolean(waitingOverADay) && (
        <p role="status" className="text-sm font-medium">
          {t(
            'pegolotti.training.orderCasesWaiting',
            '{{count}} order matches have been waiting for more than 24 hours.',
            {
              count: waitingOverADay,
              defaultValue_one: '{{count}} order match has been waiting for more than 24 hours.'
            }
          )}
        </p>
      )}
      {profileId && incomplete > 0 && <PegolottiProductOrderCaseQueue profileId={profileId} />}
    </>
  )
}
