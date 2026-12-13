export const supplierPortalSignOutPath =
  /(?:^|\/)(?:logout|logoff|signout|sign-out|deconnexion)(?:[/.]|$)/i
export const supplierPortalSignOutQuery = 'mylogout'

export const supplierPortalLoginObservation = `(() => ({
  challenge: !!document.querySelector('input[type="password"],input[autocomplete="one-time-code"]'),
  signOut: [...document.querySelectorAll('a[href],form[action]')].some((node) => {
    const visible = typeof node.checkVisibility === 'function'
      ? node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      : node.getClientRects().length > 0;
    if (!visible) {
      return false;
    }
    const route = node.getAttribute(node.tagName === 'FORM' ? 'action' : 'href');
    try {
      const url = new URL(route, window.location.href);
      return url.origin === window.location.origin &&
        (${supplierPortalSignOutPath}.test(url.pathname) || url.searchParams.has(${JSON.stringify(supplierPortalSignOutQuery)}));
    } catch {
      return false;
    }
  })
}))()`

export type SupplierPortalLoginObservation = {
  url: string
  challenge: boolean
  signOut: boolean
}

export type SupplierPortalLoginHandle = {
  close(): void
  isDestroyed(): boolean
}
