import { z } from 'zod'
import { connectorChallengePath } from './connector-portal-route-policy'

export const supplierPortalSignOutPath =
  /(?:^|\/)(?:logout|logoff|signout|signoff|sign[-_]out|log[-_]out|endsession|deconnexion)(?:[/.]|$)/i
export const supplierPortalSignOutQuery = 'mylogout'
const signInLinkPath = /(?:^|\/)(?:authorize|oauth2?|sso|auth)(?:[./_-]|$)/i

// Link hosts ignore visibility: account menus keep their logout collapsed, and sign-in often lives on a sibling host.
export const supplierPortalLoginObservation = `(() => {
  const links = [...document.querySelectorAll('a[href],form[action]')].flatMap((node) => {
    try {
      const url = new URL(node.getAttribute(node.tagName === 'FORM' ? 'action' : 'href'), window.location.href);
      return url.protocol === 'https:' ? [{ node, url }] : [];
    } catch {
      return [];
    }
  });
  const signsOut = ({ url }) =>
    ${supplierPortalSignOutPath}.test(url.pathname) || url.searchParams.has(${JSON.stringify(supplierPortalSignOutQuery)});
  const signsIn = ({ url }) => ${connectorChallengePath}.test(url.pathname) || ${signInLinkPath}.test(url.pathname);
  const hosts = (matches) => [...new Set(matches.map(({ url }) => url.hostname))].slice(0, 16);
  const focus = document.activeElement;
  return {
    editing: !!focus && (focus.tagName === 'TEXTAREA' || (focus.tagName === 'INPUT' &&
      !/^(?:search|hidden|checkbox|radio|submit|button|image|reset|file|range|color)$/i.test(focus.type))),
    challenge: !!document.querySelector('input[type="password"],input[autocomplete="one-time-code"]'),
    signOut: links.some((link) => signsOut(link) && link.url.origin === window.location.origin && (
      typeof link.node.checkVisibility === 'function'
        ? link.node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        : link.node.getClientRects().length > 0)),
    signOutHosts: hosts(links.filter(signsOut)),
    signInHosts: hosts(links.filter(signsIn))
  };
})()`

const hostList = z.array(z.string().max(253)).max(16)
export const supplierPortalLoginFlags = z.strictObject({
  challenge: z.boolean(),
  signOut: z.boolean(),
  editing: z.boolean().optional(),
  signOutHosts: hostList.optional(),
  signInHosts: hostList.optional()
})

export type SupplierPortalLoginObservation = {
  url: string
  challenge: boolean
  signOut: boolean
  /** The focus sits in a field the owner may be filling (a code, an identifier). */
  editing?: boolean
  /** Hosts of logout links or forms on the page, visible or not; absent where a producer cannot tell. */
  signOutHosts?: string[]
}

export type SupplierPortalLoginHandle = {
  close(): void
  isDestroyed(): boolean
}
