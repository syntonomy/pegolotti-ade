import { getDomain } from 'tldts'
import { supplierLoginDestinationPath } from './supplier-login-destination-address'
import { supplierLoginLinkTarget } from './supplier-login-destination'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import type { WebContents } from 'electron'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'

export function supplierRenderedLoginDestination(
  links: readonly { href: string; label: string }[],
  currentUrl: string,
  origin: string
): string | null {
  const site = getDomain(origin, { allowPrivateDomains: true })
  const portal = new Set<string>()
  const siblings = new Set<string>()
  for (const link of links) {
    const target = supplierLoginLinkTarget(link.href, link.label, currentUrl)
    const sameOrigin = target?.origin === origin
    // The login window only admits a sibling host on a sign-in path (observedLoginTarget).
    const path =
      target &&
      (sameOrigin ||
        (site &&
          isConnectorSignInPath(target.pathname) &&
          getDomain(target.hostname, { allowPrivateDomains: true }) === site)) &&
      supplierLoginDestinationPath(target.href, target.origin)
    const destination = path && new URL(path, target.origin).href
    if (destination && destination !== currentUrl) {
      ;(sameOrigin ? portal : siblings).add(destination)
    }
  }
  const destinations = portal.size ? portal : siblings
  const [selected] = destinations
  return destinations.size === 1 && selected ? selected : null
}

export async function activateSupplierRenderedLoginLink(
  contents: Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>,
  currentUrl: string,
  target: string
): Promise<boolean> {
  return (
    (await contents.executeJavaScriptInIsolatedWorld(
      SUPPLIER_PORTAL_DOM_WORLD_ID,
      [
        {
          code: `(() => {
    if (location.href !== ${JSON.stringify(currentUrl)}) return false;
    const node = [...document.querySelectorAll('a[href]')].find(anchor => {
      try { return anchor.getClientRects().length > 0 &&
        getComputedStyle(anchor).visibility !== 'hidden' &&
        new URL(anchor.getAttribute('href'), location.href).href === ${JSON.stringify(target)};
      } catch { return false; }
    });
    if (!node) return false;
    node.click();
    return true;
  })()`
        }
      ],
      true
    )) === true
  )
}
