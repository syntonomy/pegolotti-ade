import type { App } from 'electron'
import desktopProduct from '../../../shared/distribution/desktop-product'
import { getDistributionChannel } from '../../../shared/distribution/distribution-policy'

/**
 * Registers the product protocol with Windows, which NSIS installs leave unregistered. macOS reads it from
 * Info.plist and Linux packages from the desktop entry. Only packaged desktop launches register,
 * so dev, test and serve runs never take over the machine's handler.
 */
export function registerDesktopProtocolClient(
  app: Pick<App, 'isPackaged' | 'isDefaultProtocolClient' | 'setAsDefaultProtocolClient'>,
  options: { platform: NodeJS.Platform; desktopLaunch: boolean }
): boolean {
  if (
    options.platform !== 'win32' ||
    !app.isPackaged ||
    !options.desktopLaunch ||
    getDistributionChannel() === 'microsoft-store'
  ) {
    return false
  }
  if (app.isDefaultProtocolClient(desktopProduct.protocol)) {
    return false
  }
  try {
    return app.setAsDefaultProtocolClient(desktopProduct.protocol)
  } catch (error) {
    console.warn(`[protocol] Failed to register ${desktopProduct.protocol}:// links:`, error)
    return false
  }
}
