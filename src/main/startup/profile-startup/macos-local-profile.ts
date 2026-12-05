import type { App } from 'electron'
import { isAbsolute, resolve } from 'node:path'
import { getDistributionChannel } from '../../../shared/distribution/distribution-policy'

export function configureMacLocalProfilePath(
  app: Pick<App, 'getVersion' | 'commandLine' | 'setPath'>
): void {
  const localProfilePath = process.env.PEGOLOTTI_LOCAL_USER_DATA_PATH
  if (
    process.platform !== 'darwin' ||
    getDistributionChannel() !== 'direct' ||
    !app.getVersion().includes('-local.') ||
    !localProfilePath ||
    app.commandLine.hasSwitch('user-data-dir')
  ) {
    return
  }
  if (!isAbsolute(localProfilePath)) {
    throw new Error('The local Pegolotti profile path must be absolute.')
  }
  app.setPath('userData', resolve(localProfilePath))
}
