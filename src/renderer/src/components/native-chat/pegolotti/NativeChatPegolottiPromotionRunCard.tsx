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
import { useTranslate } from '@/i18n/use-translate'

function PromotionRunOutcome({
  receipt,
  nativeStatus
}: Pick<PegolottiPromotionRunCard, 'receipt' | 'nativeStatus'>): React.JSX.Element {
  const t = useTranslate()
  if (!receipt) {
    return (
      <p>
        {isFinalAutomationRunStatus(nativeStatus)
          ? t('pegolotti.promotions.1d8f3808163d', 'No coverage details saved for this run.')
          : t('pegolotti.promotions.aca66c8e61d2', 'The result of this run is not yet available.')}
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
            ? t('pegolotti.promotions.d6663ac46a55', 'Offer count unavailable')
            : t('pegolotti.promotions.6750eafbb40f', '{{count}} offers observed', {
                count: receipt.count,
                defaultValue_one: '{{count}} offer observed'
              })}
          {evidence.length > 0 && ` · ${evidence.join(' · ')}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.promotions.a31e555e7a5b', 'Collected on')}{' '}
          {formatPegolottiDate(receipt.checkedAt)}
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
            : t('pegolotti.promotions.9c8b7f2f2fa0', 'Reason unavailable for this collection')}
      </p>
      {failure?.retryAt && (
        <p>
          {t('pegolotti.promotions.361009f3d49d', 'Resumption indicated for')}{' '}
          {formatPegolottiDate(failure.retryAt)}
        </p>
      )}
      {receipt.lastSuccessAt && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.promotions.6f80bf5272f5', 'Previous successful collection on')}{' '}
          {formatPegolottiDate(receipt.lastSuccessAt)}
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
  const t = useTranslate()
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
            {t('pegolotti.promotions.e42b2676fd05', 'Promotions ·')} {result.supplierName}
          </h2>
        </div>
        <AutomationRunStatusLabel status={result.nativeStatus} />
      </CardHeader>
      <CardContent className="space-y-2 px-4 py-3 text-sm">
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.promotions.c9bdb6b2ca67', 'Run on')}{' '}
          {formatPegolottiDate(result.scheduledAt)}
        </p>
        <PromotionRunOutcome receipt={result.receipt} nativeStatus={result.nativeStatus} />
        {result.receipt?.provenance === 'legacy' && (
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.promotions.f6e4626b8659', 'Result saved in the old history.')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={navigation === 'opening'}
            onClick={() => void openRun()}
          >
            {t('pegolotti.promotions.6c55a8add9a8', 'Open in Automations')}
          </Button>
          {result.receipt?.status === 'done' && (
            <Button size="xs" variant="ghost" onClick={openSupplier}>
              {t('pegolotti.promotions.69e394877dc4', 'View current promotions')}
            </Button>
          )}
          {result.receipt?.status === 'needs_login' && (
            <Button size="xs" variant="ghost" onClick={openSupplier}>
              {t('pegolotti.promotions.e7c93eee1b33', 'Open the sheet to reconnect the supplier')}
            </Button>
          )}
        </div>
        {navigation === 'unavailable' && (
          <p role="status">
            {t(
              'pegolotti.promotions.059554f0d782',
              'This run is no longer accessible in this profile.'
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
