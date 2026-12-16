import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import type { PegolottiSupplierId } from '../../../shared/pegolotti'
import type { PegolottiSurfaceProps } from './pegolotti-surface-props'

type RecordView = 'suppliers' | 'orders' | 'invoices' | 'prices'

const PegolottiHome = lazy(() =>
  import('../components/pegolotti/PegolottiHome').then(({ PegolottiHome }) => ({
    default: PegolottiHome
  }))
)

export function PegolottiSupplierRecordsPage({
  api,
  view,
  navigation,
  activeProfileId,
  expertMode
}: PegolottiSurfaceProps & { view: RecordView }): React.JSX.Element {
  const { supplierFocus, supplierImportsRequest, screenFilters, openBusinessAssistant } = navigation
  const orderFocus = supplierFocus?.destination === 'orders' ? supplierFocus.orderFocus : undefined
  const focusIsCurrent = !orderFocus || orderFocus.profileId === activeProfileId
  const priceFocus =
    view === 'prices' &&
    supplierFocus?.destination === 'prices' &&
    supplierFocus.priceFocus?.profileId === activeProfileId
      ? supplierFocus.priceFocus
      : undefined
  const invoiceFocus =
    view === 'invoices' &&
    supplierFocus?.destination === 'invoices' &&
    supplierFocus.invoiceFocus?.profileId === activeProfileId
      ? supplierFocus.invoiceFocus
      : undefined
  const suppliersFocus = supplierFocus?.destination === 'suppliers' ? supplierFocus : undefined
  const { conditionsFocus, connectionFocus, connectorRequest, importsFocus } = suppliersFocus ?? {}
  const initialSupplier =
    focusIsCurrent &&
    (!conditionsFocus || conditionsFocus.profileId === activeProfileId) &&
    (!connectionFocus || connectionFocus.profileId === activeProfileId) &&
    (!importsFocus || importsFocus.profileId === activeProfileId)
      ? supplierFocus?.supplierId
      : undefined
  const initialConditions = conditionsFocus ? initialSupplier : undefined
  const initialConnection = connectionFocus ? initialSupplier : undefined
  const initialImports = importsFocus ? initialSupplier : undefined
  const initialOrderId = focusIsCurrent ? orderFocus?.id : undefined

  const openSupplierAgent = async (id: PegolottiSupplierId, name: string): Promise<void> => {
    const { openPegolottiSupplierAgent } = await loadSupplierAgents()
    await openPegolottiSupplierAgent(id, name)
    openBusinessAssistant()
  }
  return (
    <PegolottiHome
      key={JSON.stringify([
        view,
        initialSupplier,
        initialConditions,
        initialConnection,
        initialImports && supplierImportsRequest,
        initialOrderId,
        priceFocus,
        invoiceFocus,
        screenFilters
      ])}
      api={api}
      view={view}
      initialSupplier={initialSupplier}
      initialConditions={initialConditions}
      initialConnection={initialConnection}
      initialImports={initialImports}
      initialOrderId={initialOrderId}
      initialInvoiceFocus={invoiceFocus}
      initialInvoiceFilters={view === 'invoices' ? screenFilters : undefined}
      initialScreenFilters={screenFilters}
      initialSupplierQuery={view === 'suppliers' ? screenFilters?.query : undefined}
      initialSupplierFilter={view === 'suppliers' ? screenFilters?.status : undefined}
      initialPriceFocus={priceFocus}
      initialConnectorRequest={
        connectorRequest?.profileId === activeProfileId ? connectorRequest : undefined
      }
      expertMode={expertMode}
      supplierProfile={
        view === 'suppliers' && navigation.conversationTabs && initialSupplier
          ? (suppliersFocus?.profileTab ?? 'overview')
          : undefined
      }
      onOpenChat={openBusinessAssistant}
      onOpenSupplierAgent={openSupplierAgent}
    />
  )
}

function loadSupplierAgents() {
  return import('../lib/pegolotti-supplier-agents')
}
