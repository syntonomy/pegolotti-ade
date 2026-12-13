import { Suspense, type ReactNode } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { PegolottiPage, PegolottiPageContent } from '@/components/pegolotti/PegolottiPageHeader'
import { useAppStore } from '@/store'
import {
  getPegolottiBusinessPage,
  type PegolottiBusinessRoute
} from '../../../shared/pegolotti-business-modules'
import { PegolottiPurchasingPage } from './PegolottiPurchasingPage'
import { PegolottiSupplierRecordsPage } from './PegolottiSupplierRecordsPage'
import { CatalogueGraphScreen } from './PegolottiCatalogueGraphScreen'
import type { PegolottiNavigation, PegolottiSurfaceProps } from './pegolotti-surface-props'
import { usePegolottiExpertMode } from './use-pegolotti-expert-mode'
import { useTranslate } from '@/i18n/use-translate'

type ProductPage = PegolottiSurfaceProps['page']
type ShellPage = Exclude<ProductPage, PegolottiBusinessRoute>
type BusinessModule = NonNullable<ReturnType<typeof getPegolottiBusinessPage>>['module']
type RenderSurface = (props: PegolottiSurfaceProps) => ReactNode

const PegolottiAgents = lazy(() => import('../components/pegolotti/PegolottiAgents'))
const PegolottiLogs = lazy(() =>
  import('../components/pegolotti/PegolottiLogs').then(({ PegolottiLogs }) => ({
    default: PegolottiLogs
  }))
)
const PegolottiOverview = lazy(() =>
  import('../components/pegolotti/PegolottiOverview').then(({ PegolottiOverview }) => ({
    default: PegolottiOverview
  }))
)
const PegolottiCatalogue = lazy(() =>
  import('../components/pegolotti/PegolottiCatalogue').then(({ PegolottiCatalogue }) => ({
    default: PegolottiCatalogue
  }))
)
const PegolottiBusinessPanel = lazy(() =>
  import('../components/pegolotti/PegolottiBusinessPanel').then(({ PegolottiBusinessPanel }) => ({
    default: PegolottiBusinessPanel
  }))
)
const PegolottiRecipes = lazy(() =>
  import('../components/pegolotti/PegolottiRecipes').then(({ PegolottiRecipes }) => ({
    default: PegolottiRecipes
  }))
)
const PegolottiSupplierDiscovery = lazy(() =>
  import('../components/pegolotti/PegolottiSupplierDiscovery').then(
    ({ PegolottiSupplierDiscovery }) => ({ default: PegolottiSupplierDiscovery })
  )
)
const PegolottiPosPage = lazy(() =>
  import('../components/pegolotti/PegolottiPosPage').then(({ PegolottiPosPage }) => ({
    default: PegolottiPosPage
  }))
)
const PegolottiPurchaseStatistics = lazy(() =>
  import('../components/pegolotti/PegolottiPurchaseStatistics').then(
    ({ PegolottiPurchaseStatistics }) => ({ default: PegolottiPurchaseStatistics })
  )
)
const PegolottiTraining = lazy(() =>
  import('../components/pegolotti/PegolottiTraining').then(({ PegolottiTraining }) => ({
    default: PegolottiTraining
  }))
)
const PegolottiConnections = lazy(() =>
  import('../components/pegolotti/PegolottiConnections').then(({ PegolottiConnections }) => ({
    default: PegolottiConnections
  }))
)
const PegolottiExtensions = lazy(() =>
  import('../components/pegolotti/PegolottiExtensions').then(({ PegolottiExtensions }) => ({
    default: PegolottiExtensions
  }))
)
const NewBotDialog = lazy(() =>
  import('../components/bots/NewBotDialog').then(({ NewBotDialog }) => ({ default: NewBotDialog }))
)

function SupplierScreen(props: PegolottiSurfaceProps): React.JSX.Element {
  if (props.page === 'suppliers') {
    return <PegolottiSupplierRecordsPage {...props} view="suppliers" />
  }
  if (props.page === 'graph') {
    return <CatalogueGraphScreen {...props} />
  }
  const { api, activeProfileId, navigation } = props
  const { supplierFocus, screenFilters, openBusinessAssistant } = navigation
  const focus =
    supplierFocus?.destination === 'catalogue' &&
    (!supplierFocus.promotionFocus || supplierFocus.promotionFocus.profileId === activeProfileId)
      ? supplierFocus
      : undefined
  return (
    <PegolottiCatalogue
      key={JSON.stringify([
        activeProfileId,
        focus?.supplierId,
        focus?.productId,
        focus?.promotionFocus,
        screenFilters?.query,
        screenFilters?.catalogue
      ])}
      api={api}
      initialSupplier={focus?.supplierId}
      initialFocus={{
        productId: focus?.productId,
        query: screenFilters?.query,
        filters:
          screenFilters?.catalogue ?? (focus?.promotionFocus ? { promotionOnly: true } : undefined)
      }}
      onOpenChat={openBusinessAssistant}
    />
  )
}

function CommercialScreen({
  api,
  navigation,
  activeProfileId,
  page
}: PegolottiSurfaceProps & { page: 'stocks' | 'treasury' }): React.JSX.Element | null {
  if (!activeProfileId) {
    return null
  }
  const stockFocus =
    page === 'stocks' && navigation.stockFocus?.profileId === activeProfileId
      ? navigation.stockFocus
      : undefined
  return (
    <PegolottiBusinessPanel
      key={`${activeProfileId}:${page}`}
      page={page}
      profileId={activeProfileId}
      api={api}
      stockTarget={stockFocus?.target}
      treasuryProposal={page === 'treasury' ? navigation.treasuryProposal : undefined}
      stockCorrection={stockFocus?.correction}
      stockQuery={page === 'stocks' ? navigation.screenFilters?.query : undefined}
      onOpenChat={navigation.openBusinessAssistant}
    />
  )
}

function OperationsScreen({
  api,
  page,
  navigation,
  activeProfileId,
  expertMode
}: PegolottiSurfaceProps): React.JSX.Element {
  const { navigate, openConnectionsSettings } = navigation
  if (page === 'logs') {
    const filters = navigation.screenFilters?.logs
    const supplierId = navigation.logSupplier
    const initialFilters = supplierId ? { ...filters, supplierId } : filters
    return (
      <PegolottiLogs
        key={JSON.stringify([activeProfileId, initialFilters])}
        api={api}
        incidentWork={navigation.incidentWork}
        initialFilters={initialFilters}
      />
    )
  }
  if (page === 'overview') {
    return <PegolottiOverview key={activeProfileId} api={api} />
  }
  if (page === 'formation') {
    return <PegolottiTraining navigate={navigate} api={api} />
  }
  return (
    <PegolottiConnections
      api={api}
      onOpenSuppliers={() => navigate('suppliers')}
      onOpenPlugins={() => navigate('extensions')}
      onOpenAccountSettings={() => openConnectionsSettings('accounts')}
      onOpenAgentConnections={expertMode ? () => openConnectionsSettings('bots') : undefined}
      mobileFocusRequest={navigation.mobileFocusRequest}
    />
  )
}

const businessScreens = {
  suppliers: (props) => <SupplierScreen {...props} />,
  purchasing: (props) => <PegolottiPurchasingPage {...props} />,
  preparation: (props) => <PegolottiPurchasingPage {...props} />,
  'supplier-discovery': ({ api, activeProfileId, navigation }) =>
    activeProfileId && api.supplierDiscovery ? (
      <PegolottiSupplierDiscovery
        key={JSON.stringify([
          activeProfileId,
          navigation.discoveryFocus,
          navigation.screenFilters?.query
        ])}
        api={api.supplierDiscovery}
        profileId={activeProfileId}
        initialProductId={
          navigation.discoveryFocus?.profileId === activeProfileId
            ? navigation.discoveryFocus.productId
            : undefined
        }
        initialQuery={navigation.screenFilters?.query}
        onOpenChat={navigation.openBusinessAssistant}
      />
    ) : null,
  invoices: (props) => <PegolottiSupplierRecordsPage {...props} view="invoices" />,
  statistics: ({ api, navigation, activeProfileId }) =>
    activeProfileId && navigation.commercialAccess?.statistics === true ? (
      <PegolottiPurchaseStatistics key={activeProfileId} profileId={activeProfileId} api={api} />
    ) : null,
  'price-watch': (props) => <PegolottiSupplierRecordsPage {...props} view="prices" />,
  stocks: (props) => <CommercialScreen {...props} page="stocks" />,
  treasury: (props) => <CommercialScreen {...props} page="treasury" />,
  recipes: ({ api, navigation, activeProfileId }) =>
    activeProfileId && navigation.commercialAccess?.recipes === true ? (
      <PegolottiRecipes
        key={JSON.stringify([
          activeProfileId,
          navigation.recipeFocus,
          navigation.screenFilters?.query,
          navigation.screenFilters?.category
        ])}
        profileId={activeProfileId}
        api={api.recipeArchive}
        initialFocus={
          navigation.recipeFocus?.profileId === activeProfileId ? navigation.recipeFocus : undefined
        }
        initialMenuQuery={navigation.screenFilters?.query}
        initialMenuCategory={navigation.screenFilters?.category}
        onOpenChat={navigation.openBusinessAssistant}
      />
    ) : null,
  pos: ({ api, navigation, activeProfileId }) =>
    activeProfileId && navigation.commercialAccess?.pos === true ? (
      <PegolottiPosPage key={activeProfileId} profileId={activeProfileId} api={api.posSandbox} />
    ) : null,
  operations: (props) => <OperationsScreen {...props} />
} satisfies Record<BusinessModule, RenderSurface>

const shellScreens = {
  agents: ({ navigation, expertMode }) => (
    <PegolottiAgents
      expertMode={expertMode}
      onCreate={navigation.createAgent}
      onOpenChat={navigation.openBusinessAssistant}
      onOpenWorld={() => navigation.setWorldOpen(true)}
      onOpenSettings={() => navigation.openConnectionsSettings('bots')}
    />
  ),
  extensions: ({ navigation }) => (
    <PegolottiExtensions
      commercial={navigation.commercialModules}
      onOpenModule={navigation.navigate}
      onOpenShortcuts={() => navigation.openConnectionsSettings('shortcuts')}
    />
  )
} satisfies Record<ShellPage, RenderSurface>

function screenFor(page: ProductPage): RenderSurface {
  const business = getPegolottiBusinessPage(page)
  if (business) {
    return businessScreens[business.module]
  }
  if (isShellPage(page)) {
    return shellScreens[page]
  }
  throw new Error(`Écran Pegolotti non enregistré : ${page}`)
}

function isShellPage(page: ProductPage): page is ShellPage {
  return Object.hasOwn(shellScreens, page)
}

export function PegolottiProductPage({
  api,
  page,
  navigation
}: Pick<PegolottiSurfaceProps, 'api' | 'page' | 'navigation'>): React.JSX.Element {
  const t = useTranslate()
  const activeProfileId = useAppStore((state) => state.activeOrcaProfileId)
  const { expertMode } = usePegolottiExpertMode()
  const renderScreen = screenFor(page)
  return (
    <Suspense
      fallback={
        <PegolottiPage>
          <PegolottiPageContent>
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <LoadingSpinner className="size-4" />{' '}
              {t('pegolotti.navigation.c2301e01ee91', 'Loading…')}
            </p>
          </PegolottiPageContent>
        </PegolottiPage>
      }
    >
      {renderScreen({ api, page, navigation, activeProfileId, expertMode })}
    </Suspense>
  )
}

export function PegolottiNewAgent({
  navigation,
  expertMode
}: {
  navigation: PegolottiNavigation
  expertMode: boolean
}): React.JSX.Element | null {
  if (!navigation.createAgentOpen) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <NewBotDialog
        open
        presentation={expertMode ? 'pegolotti-expert' : 'pegolotti-simple'}
        onCreated={() => navigation.openBusinessAssistant()}
        onOpenChange={(open, made) => {
          navigation.setCreateAgentOpen(open)
          if (made && !expertMode) {
            navigation.navigate('agents')
          }
        }}
      />
    </Suspense>
  )
}
