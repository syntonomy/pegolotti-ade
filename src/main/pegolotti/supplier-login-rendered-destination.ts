import { getDomain } from 'tldts'
import { supplierLoginDestinationPath } from './supplier-login-destination-address'
import { supplierLoginLinkTarget } from './supplier-login-destination'
import type { WebContents } from 'electron'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'

export function supplierRenderedLoginDestination(
  links: readonly { href: string; label: string }[],
  currentUrl: string,
  origin: string
): string | null {
  const site = getDomain(origin, { allowPrivateDomains: true })
  const destinations = new Set<string>()
  for (const link of links) {
    const target = supplierLoginLinkTarget(link.href, link.label, currentUrl)
    const path =
      target &&
      site &&
      getDomain(target.hostname, { allowPrivateDomains: true }) === site &&
      supplierLoginDestinationPath(target.href, target.origin)
    if (path && new URL(path, target.origin).href !== currentUrl) {
      destinations.add(new URL(path, target.origin).href)
    }
  }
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
