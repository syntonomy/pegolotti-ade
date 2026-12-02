import { useState } from 'react'
import { CalendarCheck2 } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { openSupplierAutomation } from '@/components/automations/open-supplier-automation'
import { AutomationRunStatusLabel } from '@/components/automations/runs/AutomationRunStatusDot'
import { formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import { pegolottiLogLabels } from '@/components/pegolotti/pegolotti-log-copy'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import { isFinalAutomationRunStatus } from '../../../../../shared/automations/history/automation-run'
import type { PegolottiPromotionRunCard } from '../../../../../shared/pegolotti-promotion-run-card'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

function PromotionRunOutcome({
  receipt,
  nativeStatus
}: Pick<PegolottiPromotionRunCard, 'receipt' | 'nativeStatus'>): React.JSX.Element {
  if (!receipt) {
    return (
      <p>
        {isFinalAutomationRunStatus(nativeStatus)
          ? 'Aucun détail de couverture conservé pour ce passage.'
          : 'Le résultat de ce passage n’est pas encore disponible.'}
      </p>
    )
  }
  if (receipt.status === 'done') {
    const evidence = [
      receipt.coverage === 'listed' && 'Sélection du portail vérifiée',
      receipt.coverage === 'partial' && 'Couverture partielle',
      receipt.store && `Site fournisseur ${receipt.store}`
    ].filter(Boolean)
    return (
      <>
        <p>
          {receipt.count === null
            ? 'Nombre d’offres indisponible'
            : `${receipt.count} offre${receipt.count === 1 ? '' : 's'} observée${receipt.count === 1 ? '' : 's'}`}
          {evidence.length > 0 && ` · ${evidence.join(' · ')}`}
        </p>
        <p className="text-xs text-muted-foreground">
          Relevé le {formatPegolottiDate(receipt.checkedAt)}
        </p>
      </>
    )
  }
  const failure = receipt.failure
  return (
    <>
      <p>
        {failure
          ? pegolottiLogLabels[failure.code]
          : receipt.status === 'needs_login'
            ? pegolottiLogLabels['login-required']
            : 'Motif indisponible pour ce relevé'}
      </p>
      {failure?.retryAt && <p>Reprise indiquée pour le {formatPegolottiDate(failure.retryAt)}</p>}
      {receipt.lastSuccessAt && (
        <p className="text-xs text-muted-foreground">
          Relevé précédent réussi le {formatPegolottiDate(receipt.lastSuccessAt)}
        </p>
      )}
    </>
  )
}

export function NativeChatPegolottiPromotionRunCard({
  result
}: {
  result: PegolottiPromotionRunCard
}): React.JSX.Element | null {
  const owner = useNativeChatVisualOwner()
  const mounted = useMountedRef()
  const active = useAppStore(
    (state) => state.activeOrcaProfileId === result.profileId && !state.orcaProfileSwitching
  )
  const [navigation, setNavigation] = useState<'idle' | 'opening' | 'unavailable'>('idle')
  if (!active || owner?.target.kind !== 'local') {
    return null
  }

  async function openRun(): Promise<void> {
    setNavigation('opening')
    const opened = await openSupplierAutomation(result.supplierId, 'promotions', result)
    if (mounted.current) {
      setNavigation(opened ? 'idle' : 'unavailable')
    }
  }

  function openSupplier(): void {
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    const { profileId, supplierId } = result
    if (orcaProfileSwitching || activeOrcaProfileId !== profileId) {
      return
    }
    if (result.receipt?.status === 'needs_login') {
      requestPegolottiNavigation({ destination: 'suppliers', supplierId })
    } else if (result.receipt?.status === 'done') {
      requestPegolottiNavigation({
        destination: 'catalogue',
        supplierId,
        promotionFocus: { profileId }
      })
    }
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <CalendarCheck2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="text-sm font-semibold wrap-anywhere">
            Promotions · {result.supplierName}
          </h2>
        </div>
        <AutomationRunStatusLabel status={result.nativeStatus} />
      </CardHeader>
      <CardContent className="space-y-2 px-4 py-3 text-sm">
        <p className="text-xs text-muted-foreground">
          Passage du {formatPegolottiDate(result.scheduledAt)}
        </p>
        <PromotionRunOutcome receipt={result.receipt} nativeStatus={result.nativeStatus} />
        {result.receipt?.provenance === 'legacy' && (
          <p className="text-xs text-muted-foreground">
            Résultat conservé dans l’ancien historique.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={navigation === 'opening'}
            onClick={() => void openRun()}
          >
            Ouvrir dans Automatisations
          </Button>
          {result.receipt?.status === 'done' && (
            <Button size="xs" variant="ghost" onClick={openSupplier}>
              Voir les promotions actuelles
            </Button>
          )}
          {result.receipt?.status === 'needs_login' && (
            <Button size="xs" variant="ghost" onClick={openSupplier}>
              Ouvrir la fiche pour reconnecter le fournisseur
            </Button>
          )}
        </div>
        {navigation === 'unavailable' && (
          <p role="status">Ce passage n’est plus accessible dans ce profil.</p>
        )}
      </CardContent>
    </Card>
  )
}
