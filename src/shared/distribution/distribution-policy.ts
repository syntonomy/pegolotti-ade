export type DistributionChannel = 'direct' | 'mac-app-store' | 'microsoft-store'

declare const PEGOLOTTI_DISTRIBUTION: DistributionChannel

export function getDistributionChannel(): DistributionChannel {
  if (typeof process !== 'undefined') {
    if ('mas' in process && process.mas === true) {
      return 'mac-app-store'
    }
    if ('windowsStore' in process && process.windowsStore === true) {
      return 'microsoft-store'
    }
  }
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- absent outside distribution builds.
  return typeof PEGOLOTTI_DISTRIBUTION !== 'undefined' ? PEGOLOTTI_DISTRIBUTION : 'direct'
}

export const distributionChannel = getDistributionChannel()

export const distributionCapabilities = {
  storeManagedUpdates: distributionChannel !== 'direct',
  localInteractiveTerminals: distributionChannel !== 'mac-app-store',
  computerControl: distributionChannel !== 'mac-app-store',
  externalRuntimeDownloads: distributionChannel !== 'mac-app-store',
  externalPluginInstallation: distributionChannel !== 'mac-app-store'
} as const
