import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiProductProposalAction({ uid }: { uid: string }) {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const load = window.api?.pegolotti?.restaurantStore?.proposalReview
  if (!load || !profileId) {
    return null
  }

  async function openDecision(): Promise<void> {
    if (!load || !profileId || pending) {
      return
    }
    setPending(true)
    setMessage(null)
    return await finishPegolottiAction(
      async () => {
        try {
          const review = await load(profileId, uid)
          if (useAppStore.getState().activeOrcaProfileId !== profileId) {
            return
          }
          if (!review || review.profileId !== profileId || review.uid !== uid) {
            setMessage(
              'Les preuves restent dans cette tâche. La référence catalogue exacte reste à vérifier.'
            )
            return
          }
          if (
            !requestPegolottiNavigation({
              destination: 'store',
              focus: { profileId, productId: review.productId, proposalUid: uid }
            })
          ) {
            setMessage('Mon magasin est indisponible dans cette fenêtre.')
          }
        } catch {
          if (useAppStore.getState().activeOrcaProfileId === profileId) {
            setMessage('La décision n’a pas pu être retrouvée.')
          }
        }
      },
      () => {
        setPending(false)
      }
    )
  }

  return (
    <div className="space-y-1">
      <Button size="xs" variant="outline" disabled={pending} onClick={() => void openDecision()}>
        <ArrowUpRight aria-hidden="true" />{' '}
        {t('pegolotti.products.3208f3460585', 'Open decision in My Store')}
      </Button>
      {message && (
        <p className="text-xs text-muted-foreground" role="status">
          {message}
        </p>
      )}
    </div>
  )
}
