import { RestaurantMenuBrowser } from '../pegolotti/restaurant-menu-browser'
import {
  RestaurantMenuReadError,
  type RestaurantMenuSource
} from '../pegolotti/restaurant-menu-source'
import type { RestaurantMenuStore } from '../pegolotti/restaurant-menu-store'

export const restaurantMenuBrowser = new RestaurantMenuBrowser()

export async function readNativeRestaurantMenu(
  profileId: string,
  source: RestaurantMenuSource,
  store: RestaurantMenuStore,
  assertCurrent: () => void
) {
  try {
    const result = await restaurantMenuBrowser.readConnector(profileId, source)
    assertCurrent()
    return store.stage(result)
  } catch (error) {
    assertCurrent()
    if (!(error instanceof RestaurantMenuReadError) || error.code === 'delivery-context-required') {
      throw error
    }
    return store.preview(source.url, assertCurrent)
  }
}
