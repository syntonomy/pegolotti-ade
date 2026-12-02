import type { PegolottiProductReviewActivityUpdate } from '../../../../../shared/pegolotti-product-review-activity'
import { shareProfileActivityFeed } from './profile-activity-feed'

export type ProductReviewFeed = Omit<PegolottiProductReviewActivityUpdate, 'profileId'>

const project = ({ profileId, ...value }: PegolottiProductReviewActivityUpdate) => ({
  profileId,
  activity: value
})

export const subscribeToProductReviewActivity = shareProfileActivityFeed<ProductReviewFeed>(() => {
  const api = window.api?.pegolotti
  if (!api?.productReviewActivity || !api.onProductReviewActivity) {
    return undefined
  }
  return {
    read: async () => project(await api.productReviewActivity()),
    subscribe: (onChange) => api.onProductReviewActivity((update) => onChange(project(update)))
  }
})
