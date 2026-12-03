import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import { Boxes, RefreshCw, ShoppingBasket, Wallet } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useAppStore } from '@/store'
import type { PegolottiBasketStockTarget } from '../../../../shared/pegolotti-basket'
import type { PegolottiCommercialModules } from '../../../../shared/pegolotti-commercial-modules'
import type { PegolottiTreasuryBudgetProposal } from '../../../../shared/pegolotti-treasury-budget'
import type { PegolottiStockCorrectionProposal } from '../../../../shared/pegolotti-stock-chat'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiBasketTreasuryProof } from './PegolottiBasketTreasuryProof'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiStocks } from './PegolottiStocks'
import { PegolottiTreasury } from './PegolottiTreasury'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type CommercialApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'commercialModules' | 'prepareStocksAssistant' | 'prepareTreasuryAssistant' | 'basketDraft'
> &
  Partial<Pick<NonNullable<Window['api']['pegolotti']>, 'restaurantStore'>>

export function PegolottiBusinessPanel({
  page,
  profileId,
  api,
  stockTarget,
  stockCorrection,
  stockQuery,
  treasuryProposal,
  onOpenChat
}: {
  page: 'stocks' | 'treasury'
  profileId: string
  api: CommercialApi
  stockTarget?: PegolottiBasketStockTarget
  stockCorrection?: PegolottiStockCorrectionProposal
  stockQuery?: string
  treasuryProposal?: PegolottiTreasuryBudgetProposal
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [modules, setModules] = useState<PegolottiCommercialModules>()
  const [attempt, setAttempt] = useState(0)
  const [readFailed, setReadFailed] = useState(false)
  const [openingPreparation, setOpeningPreparation] = useState(false)
  const [preparationFailed, setPreparationFailed] = useState(false)
  const isStocks = page === 'stocks'
  const title = isStocks ? 'Stocks' : 'Trésorerie'
  const { commercialModules } = api
  const treasury = modules?.treasuryBudget
  const preparation = modules?.treasuryPreparation

  useEffect(() => {
    let current = true
    void commercialModules.read(profileId, page).then(
      (result) => {
        if (current) {
          setModules(result)
        }
      },
      () => {
        if (current) {
          setReadFailed(true)
        }
      }
    )
    return () => {
      current = false
    }
  }, [commercialModules, attempt, page, profileId])

  function reload(): void {
    setReadFailed(false)
    setModules(undefined)
    setAttempt((value) => value + 1)
  }

  async function openPreparation(): Promise<void> {
    setOpeningPreparation(true)
    setPreparationFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          const { revision } = await api.basketDraft()
          const state = useAppStore.getState()
          if (state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching) {
            const opened = requestPegolottiNavigation({
              destination: 'store',
              basketDraftChange: { kind: 'basket-draft-open', profileId, revision }
            })
            setPreparationFailed(!opened)
          }
        } catch {
          setPreparationFailed(true)
        }
      },
      () => {
        setOpeningPreparation(false)
      }
    )
  }

  function refreshStocks(): void {
    void commercialModules
      .read(profileId, 'stocks')
      .then((updated) => {
        const state = useAppStore.getState()
        if (state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching) {
          setModules((current) => current && { ...current, physicalStock: updated.physicalStock })
        }
      })
      .catch(() => {})
  }

  return (
    <PegolottiPage aria-label={title}>
      <PegolottiPageHeader title={title} icon={isStocks ? Boxes : Wallet}>
        <PegolottiAgentButton
          role={page === 'stocks' ? 'stocks' : 'treasury'}
          name={isStocks ? 'Agent Stocks' : 'Agent Trésorerie'}
          prepare={
            isStocks
              ? api.prepareStocksAssistant
              : () => api.prepareTreasuryAssistant({ profileId })
          }
          onOpened={onOpenChat}
        />
        {modules && (
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw aria-hidden="true" /> {t('pegolotti.desktop.62b7866f7660', 'Refresh')}
          </Button>
        )}
        {!isStocks && treasury && treasury.status !== 'unavailable' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={openingPreparation}
            onClick={() => void openPreparation()}
          >
            <ShoppingBasket aria-hidden="true" />{' '}
            {t('pegolotti.desktop.e99a542f039d', 'Open order preparation')}
          </Button>
        )}
      </PegolottiPageHeader>
      <PegolottiPageContent className="space-y-3">
        {!isStocks && preparationFailed && (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'pegolotti.desktop.c18d431370eb',
              'Order preparation could not be opened. Try again or open My Store.'
            )}
          </p>
        )}
        {readFailed || modules?.status === 'unavailable' ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <p role="alert" className="text-sm">
                {t('pegolotti.desktop.cd4b54b02aa7', 'Module data is unavailable.')}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={reload}>
                  {t('pegolotti.desktop.b70ab8069846', 'Retry')}
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : !modules ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoadingSpinner className="size-4" />{' '}
            {t('pegolotti.desktop.329836428f8e', 'Loading data…')}
          </p>
        ) : (
          <>
            {isStocks ? (
              <PegolottiStocks
                key={JSON.stringify([stockTarget, stockCorrection, stockQuery])}
                modules={modules}
                profileId={profileId}
                target={stockTarget}
                correction={stockCorrection}
                initialQuery={stockQuery}
                renderAssistant={(productId, name) => (
                  <PegolottiAgentButton
                    name="Demander sur ce stock"
                    iconOnly
                    prepare={api.prepareStocksAssistant}
                    onOpened={onOpenChat}
                    draft={{
                      text: `Quel est le stock de « ${name} » et quels sont ses derniers mouvements ?`,
                      context: `Lis le registre exact avec consulter_stock_article et ${JSON.stringify({ productId })}.`
                    }}
                  />
                )}
                inventory={
                  api.restaurantStore &&
                  typeof commercialModules.readInventory === 'function' &&
                  typeof commercialModules.recordInventory === 'function'
                    ? {
                        api: commercialModules,
                        listProducts: api.restaurantStore.listProducts,
                        onRecorded: refreshStocks
                      }
                    : undefined
                }
                save={async (input) =>
                  setModules(await commercialModules.saveStorageZones(profileId, input))
                }
              />
            ) : treasury && treasury.status !== 'unavailable' ? (
              <>
                <PegolottiTreasury
                  key={JSON.stringify([treasury.version, treasuryProposal])}
                  view={treasury}
                  proposal={treasuryProposal}
                  save={async (input) =>
                    setModules(await commercialModules.saveTreasury(profileId, input))
                  }
                />
                {preparation?.kind === 'receipt' ? (
                  <PegolottiBasketTreasuryProof
                    target={preparation.target}
                    onAgentOpened={onOpenChat}
                    allowBudgetNavigation={false}
                  />
                ) : preparation?.kind === 'saved-quote' ? (
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      {t('pegolotti.desktop.41cbe39fbad1', 'Latest saved quote')}
                      {preparation.asOf &&
                        t('pegolotti.desktop.3e87cab1b177', ' · Prices as of {{value0}}', {
                          value0: formatPegolottiDate(preparation.asOf)
                        })}
                      {t(
                        'pegolotti.desktop.cefc7b334824',
                        '. Recalculate after changing the budget to get an up-to-date projection.'
                      )}
                    </p>
                    <PegolottiBasketTreasuryProof
                      projection={preparation.projection}
                      allowBudgetNavigation={false}
                    />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t(
                      'pegolotti.desktop.5bd802db0d88',
                      'Calculate order preparation to see the projected payment and reserve check.'
                    )}
                  </p>
                )}
              </>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                {t('pegolotti.desktop.59587fb44443', "This restaurant's budget is unavailable.")}
              </p>
            )}
          </>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
