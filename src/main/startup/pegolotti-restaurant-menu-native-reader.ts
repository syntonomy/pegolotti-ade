import { RestaurantMenuBrowser } from '../pegolotti/restaurant-menu-browser'
import {
  RestaurantMenuReadError,
  type RestaurantMenuSource
} from '../pegolotti/restaurant-menu-source'
import type { PegolottiService } from '../pegolotti'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'

export const restaurantMenuBrowser = new RestaurantMenuBrowser()

export async function readNativeRestaurantMenu(
  profileId: string,
  source: RestaurantMenuSource,
  store: Pick<PegolottiService['restaurantMenu'], 'stage' | 'preview'>,
  assertCurrent: () => void
) {
  try {
    const result = await restaurantMenuBrowser.readConnector(profileId, source)
    assertCurrent()
    return await withPegolottiDatabaseAuthority(assertCurrent, () => store.stage(result))
  } catch (error) {
    assertCurrent()
    if (!(error instanceof RestaurantMenuReadError) || error.code === 'delivery-context-required') {
      throw error
    }
    return await withPegolottiDatabaseAuthority(assertCurrent, () =>
      store.preview(source.url, assertCurrent)
    )
  }
}
