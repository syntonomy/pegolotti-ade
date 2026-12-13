import desktopProduct from '../distribution/desktop-product'
import { releaseUpdatesEnabled } from './release-update-policy'

export function isAutomaticUpdatesEnabled(value: boolean | undefined): boolean {
  return releaseUpdatesEnabled && (value ?? desktopProduct.automaticUpdatesByDefault)
}
