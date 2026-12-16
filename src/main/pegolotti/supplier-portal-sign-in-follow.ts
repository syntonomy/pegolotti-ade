import type { BrowserWindow } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { isAbortedNavigationError } from '../browser/agent-browser/commands/agent-browser-navigation-settle'
import { isConnectorSideEffectPath, isConnectorSignInPath } from './connector-portal-route-policy'
import { SupplierLoginIdentity } from './supplier-login-identity'
import { settleSupplierPortalLoad } from './supplier-portal-automatic-login'
import type { SupplierPortalLogin } from './supplier-portal-browser-policy'
import {
  supplierPortalSignOutPath,
  supplierPortalSignOutQuery
} from './supplier-portal-login-observation'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'
import { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import { activateSupplierSignInControl } from './supplier-portal-sign-in-control'

const FOLLOW_TIMEOUT_MS = 30_000
const QUIET_MS = 2_000

export type HiddenSignInPorts = {
  origin: string
  lifetime: AbortSignal
  unavailable: () => 'unsupported' | 'busy' | null
  access: {
    restoreNativeSession: () => Promise<void>
    persistNativeSession: () => Promise<void>
  }
  slot: {
    current: () => SupplierPortalLogin | undefined
    assign: (login: SupplierPortalLogin | undefined) => void
  }
  createWindow: (identity: SupplierLoginIdentity) => BrowserWindow
}

/** Where the site's own sign-in redirects ended; `url` carries no query, `href` stays in memory. */
export type SupplierSignInFollow =
  | {
      url: string
      href: string
      challenge: boolean
      document: Awaited<ReturnType<typeof readSupplierRenderedDocument>>
    }
  | 'busy'
  | 'failed'

/**
 * Loads a page of the supplier's site in a hidden window and lets the site redirect. It fills nothing;
 * with `control` it clicks once the page's own sign-in control carrying that label.
 */
export async function followSupplierSignIn(
  ports: HiddenSignInPorts,
  url: string,
  control?: string
): Promise<SupplierSignInFollow> {
  const target = URL.parse(url)
  if (
    !target ||
    target.hash ||
    !mayNavigateSupplierPortal(ports, target.href) ||
    isConnectorSideEffectPath(target.pathname) ||
    supplierPortalSignOutPath.test(target.pathname) ||
    target.searchParams.has(supplierPortalSignOutQuery)
  ) {
    return 'failed'
  }
  if (ports.unavailable()) {
    return 'busy'
  }
  const scope = new AbortController()
  const timeout = setTimeout(() => scope.abort(), FOLLOW_TIMEOUT_MS)
  const signal = AbortSignal.any([ports.lifetime, scope.signal])
  let login: SupplierPortalLogin | undefined
  try {
    await ports.access.restoreNativeSession()
    if (ports.unavailable()) {
      return 'busy'
    }
    // Identity hosts are admitted only as this origin's own sign-in redirects reach them.
    const identity = new SupplierLoginIdentity(target.origin, signal)
    const window = ports.createWindow(identity)
    login = { window, onReturn: () => {}, identity, hidden: true }
    ports.slot.assign(login)
    const contents = window.webContents
    await window.loadURL(target.href).catch((error: unknown) => {
      if (!isAbortedNavigationError(error)) {
        throw error
      }
    })
    const quiet = async () => {
      for (;;) {
        if (contents.isLoading()) {
          await settleSupplierPortalLoad(contents, signal, 10_000)
        }
        const settled = contents.getURL()
        await delay(QUIET_MS, undefined, { signal })
        if (!contents.isLoading() && contents.getURL() === settled) {
          return
        }
      }
    }
    await quiet()
    if (control && (await activateSupplierSignInControl(contents, control))) {
      await quiet()
    }
    const document = await readSupplierRenderedDocument(contents)
    const landed = URL.parse(contents.getURL())
    await ports.access.persistNativeSession().catch(() => undefined)
    if (!landed) {
      return 'failed'
    }
    return {
      url: landed.origin + landed.pathname,
      href: landed.href,
      challenge:
        document.challenge ||
        isConnectorSignInPath(landed.pathname) ||
        !mayNavigateSupplierPortal(ports, landed.href),
      document
    }
  } catch {
    return 'failed'
  } finally {
    clearTimeout(timeout)
    scope.abort()
    if (login) {
      if (ports.slot.current() === login) {
        ports.slot.assign(undefined)
      }
      if (!login.window.isDestroyed()) {
        login.window.destroy()
      }
    }
  }
}
