import desktopProduct from '../../../resources/pegolotti/product.json'
import { distributionCapabilities } from '../distribution/distribution-policy'

export const releaseUpdatesEnabled =
  desktopProduct.releaseUpdates && !distributionCapabilities.storeManagedUpdates
