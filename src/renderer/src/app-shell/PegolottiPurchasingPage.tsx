import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { pegolottiBasketDraftChangeKey } from '../../../shared/pegolotti-basket-draft-edit'
import { PegolottiSupplierRecordsPage } from './PegolottiSupplierRecordsPage'
import type { PegolottiSurfaceProps } from './pegolotti-surface-props'

const PegolottiRestaurantStore = lazy(() =>
  import('../components/pegolotti/PegolottiRestaurantStore').then(
    ({ PegolottiRestaurantStore }) => ({
      default: PegolottiRestaurantStore
    })
  )
)
const PegolottiBasketPlanner = lazy(() =>
  import('../components/pegolotti/PegolottiBasketPlanner').then(({ PegolottiBasketPlanner }) => ({
    default: PegolottiBasketPlanner
  }))
)

export function PegolottiPurchasingPage(props: PegolottiSurfaceProps): React.JSX.Element {
  const { api, page, navigation, activeProfileId } = props
  if (page === 'orders') {
    return <PegolottiSupplierRecordsPage {...props} view="orders" />
  }
  if (page === 'preparation') {
    return (
      <PegolottiBasketPlanner
        key={JSON.stringify([
          activeProfileId,
          navigation.basketReceipt?.receiptId,
          navigation.basketDraftChange &&
            pegolottiBasketDraftChangeKey(navigation.basketDraftChange)
        ])}
        profileId={activeProfileId}
        receiptTarget={navigation.basketReceipt}
        draftChange={navigation.basketDraftChange}
        onOpenChat={navigation.openBusinessAssistant}
        onBackToStore={() => navigation.navigate('store')}
      />
    )
  }

  return (
    <PegolottiRestaurantStore
      key={JSON.stringify([
        activeProfileId,
        navigation.storeFocus,
        navigation.screenFilters?.query,
        navigation.screenFilters?.unit
      ])}
      api={api}
      focus={navigation.storeFocus}
      initialQuery={navigation.screenFilters?.query}
      initialUnit={navigation.screenFilters?.unit}
      stocksAvailable={navigation.commercialAccess?.stocks}
      discoveryAvailable={navigation.commercialAccess?.['supplier-discovery']}
      onOpenChat={navigation.openBusinessAssistant}
    />
  )
}
