import desktopProduct from '../../../shared/distribution/desktop-product'
import { isPluginInstallLinkArgument } from '../../../shared/plugins/catalog/plugin-install-link'
import { parseSkillShareId } from '../../../shared/skills/sharing/skill-share-link'

/** macOS open-url: claim only links Orca routes, so other schemes keep their default handling. */
export function isRoutedOrcaDeepLink(url: string): boolean {
  return parseSkillShareId(url) !== null || isPluginInstallLinkArgument(url)
}

/** The desktop registration is product-specific; runtime link parsers keep the Orca format. */
export function normalizeDesktopDeepLink(value: string): string {
  const trimmed = value.trim()
  const prefix = `${desktopProduct.protocol}://`
  return trimmed.slice(0, prefix.length).toLowerCase() === prefix
    ? `orca://${trimmed.slice(prefix.length)}`
    : value
}
