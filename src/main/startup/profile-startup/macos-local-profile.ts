import type { App } from 'electron'
import { isAbsolute, join, resolve } from 'node:path'
import {
  getDistributionChannel,
  type DistributionChannel
} from '../../../shared/distribution/distribution-policy'
import desktopProduct from '../../../shared/distribution/desktop-product'

export function configureMacLocalProfilePath(
  app: Pick<App, 'getVersion' | 'getPath' | 'setPath'> & {
    commandLine: Pick<App['commandLine'], 'hasSwitch'>
  },
  {
    platform = process.platform,
    channel = getDistributionChannel(),
    env = process.env
  }: { platform?: NodeJS.Platform; channel?: DistributionChannel; env?: NodeJS.ProcessEnv } = {}
): void {
  if (platform !== 'darwin' || channel !== 'direct' || app.commandLine.hasSwitch('user-data-dir')) {
    return
  }
  const localProfilePath =
    app.getVersion().includes('-local.') && env.PEGOLOTTI_LOCAL_USER_DATA_PATH
  if (localProfilePath) {
    if (!isAbsolute(localProfilePath)) {
      throw new Error('The local Pegolotti profile path must be absolute.')
    }
    app.setPath('userData', resolve(localProfilePath))
  } else if (desktopProduct.profileDirectoryName) {
    app.setPath('userData', join(app.getPath('appData'), desktopProduct.profileDirectoryName))
  }
}
