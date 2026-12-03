import { Suspense, useMemo, useState } from 'react'
import { ArrowLeft, Box } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import {
  PegolottiPage,
  PegolottiPageContent,
  PegolottiPageHeader
} from '@/components/pegolotti/PegolottiPageHeader'
import { PegolottiBusinessWorkspace } from '@/components/pegolotti/pegolotti-business-workspace'
import type { PegolottiWorldScope } from '@/components/pegolotti/world/world-role-stations'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { PegolottiLiveSupplierId } from '../../../shared/pegolotti'
import { getPegolottiBusinessPage } from '../../../shared/pegolotti-business-modules'
import { PegolottiProductPage } from './PegolottiSurfaces'
import type { usePegolottiNavigation } from './use-pegolotti-navigation'
import { useTranslate } from '@/i18n/use-translate'
import { pegolottiBusinessPageTitles } from '@/lib/pegolotti-business-page-titles'

type Navigation = ReturnType<typeof usePegolottiNavigation>
type ProductPage = NonNullable<Navigation['page']>
const PegolottiAgentWorld = lazy(() => import('@/components/pegolotti/world/PegolottiAgentWorld'))

export function PegolottiWorkspaceViews({
  api,
  page,
  navigation,
  expertMode,
  assistantDetailContainer
}: {
  api: NonNullable<Window['api']['pegolotti']>
  page: ProductPage
  navigation: Navigation
  expertMode: boolean
  assistantDetailContainer?: HTMLElement | null
}): React.JSX.Element {
  const t = useTranslate()
  const pageTitles = pegolottiBusinessPageTitles(t)
  const [supplier, setSupplier] = useState<{ supplierId: PegolottiLiveSupplierId; name: string }>()
  const business = getPegolottiBusinessPage(page)
  const worldRole = business?.worldRole
  const supplierWorld = page === 'suppliers' ? supplier : undefined
  const worldTitle =
    page === 'agents'
      ? 'L’équipe en 3D'
      : (supplierWorld?.name ?? (worldRole && business ? pageTitles[business.route] : undefined))
  const scope: PegolottiWorldScope | undefined = supplierWorld
    ? { supplierId: supplierWorld.supplierId }
    : worldRole && {
        role: page === 'store' && navigation.assistantRole === 'products' ? 'products' : worldRole
      }
  const viewingWorld = navigation.worldOpen && Boolean(worldTitle)
  const {
    assistantRole,
    businessAssistantOpen,
    closeBusinessAssistant,
    openBusinessAssistant,
    clearBusinessAssistant,
    setWorldOpen
  } = navigation
  const workspace = useMemo(
    () => ({
      assistantRole,
      inMainAssistant: assistantDetailContainer !== undefined,
      assistantDetailContainer,
      assistantOpen: businessAssistantOpen,
      closeAssistant: closeBusinessAssistant,
      reopenAssistant: openBusinessAssistant,
      openWorld: worldRole ? () => setWorldOpen(true) : undefined,
      openSupplierWorld: (selected: NonNullable<typeof supplier>) => {
        setSupplier(selected)
        setWorldOpen(true)
      },
      onSupplierChanged: clearBusinessAssistant
    }),
    [
      assistantRole,
      assistantDetailContainer,
      worldRole,
      businessAssistantOpen,
      clearBusinessAssistant,
      closeBusinessAssistant,
      openBusinessAssistant,
      setWorldOpen
    ]
  )
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className={viewingWorld ? 'hidden' : 'flex min-h-0 min-w-0 flex-1'}>
        <PegolottiBusinessWorkspace.Provider value={workspace}>
          <PegolottiProductPage api={api} page={page} navigation={navigation} />
        </PegolottiBusinessWorkspace.Provider>
      </div>
      {viewingWorld && worldTitle && (
        <PegolottiPage>
          <PegolottiPageHeader title={worldTitle} icon={Box}>
            <Button type="button" variant="outline" onClick={() => navigation.setWorldOpen(false)}>
              <ArrowLeft aria-hidden="true" />{' '}
              {t('pegolotti.workspaces.100f6e59811c', 'Back to screen')}
            </Button>
          </PegolottiPageHeader>
          <PegolottiPageContent>
            <Suspense fallback={<LoadingSpinner />}>
              <PegolottiAgentWorld
                scope={scope}
                conversation={navigation.assistantConversation}
                onOpenWorkspace={expertMode ? () => navigation.navigate('workspaces') : undefined}
              />
            </Suspense>
          </PegolottiPageContent>
        </PegolottiPage>
      )}
    </div>
  )
}
