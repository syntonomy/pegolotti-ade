import desktopProduct from '../distribution/desktop-product'
import { distributionCapabilities } from '../distribution/distribution-policy'

export const releaseUpdatesEnabled =
  desktopProduct.releaseUpdates && !distributionCapabilities.storeManagedUpdates
