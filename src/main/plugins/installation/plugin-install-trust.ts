import type { PluginInstallSource } from '../../../shared/plugins/installation/plugin-install-lockfile'
import { isMacAppStoreBuild } from '../../../shared/mac-app-store'
import { matchesReleasedCommercialExtension } from '../../pegolotti/commercial-extension-source'
import {
  isOfficialMarketplaceGitSource,
  isOfficialOrganizationGitSource,
  hasOfficialPluginPublisher,
  isReservedPluginIdentity
} from '../../../shared/plugins/catalog/plugin-marketplace'

export function pluginInstallTrustError(
  pluginKey: string,
  source: PluginInstallSource,
  contentHash?: string
): string | null {
  if (isMacAppStoreBuild && source.kind !== 'bundled') {
    return 'This Mac App Store edition receives extensions only through App Store updates.'
  }
  if (source.kind === 'bundled') {
    return source.bundleId === pluginKey &&
      (hasOfficialPluginPublisher(pluginKey) ||
        (isMacAppStoreBuild && matchesReleasedCommercialExtension(pluginKey, contentHash)))
      ? null
      : 'bundled plugins must use the official stablyai publisher'
  }
  if (!isReservedPluginIdentity(pluginKey)) {
    return null
  }
  // Why the catalog and not the repository: a direct Git URL or another catalog could point
  // at any stablyai repository, including one never meant to ship.
  return source.kind === 'marketplace' &&
    isOfficialMarketplaceGitSource(source.marketplace.url) &&
    isOfficialOrganizationGitSource(source.plugin.url)
    ? null
    : `${pluginKey} uses a name reserved for official Orca plugins; Orca installs it only from its official catalog`
}
