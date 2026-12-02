import type { PegolottiBasketCartActivity } from '../../../../../shared/pegolotti-basket-carts'
import { shareProfileActivityFeed } from './profile-activity-feed'

export const subscribeToBasketCartActivity = shareProfileActivityFeed<PegolottiBasketCartActivity>(
  () => {
    const api = window.api?.pegolotti
    return api?.basketCartActivity && api.onBasketCartActivity
      ? { read: api.basketCartActivity, subscribe: api.onBasketCartActivity }
      : undefined
  }
)
