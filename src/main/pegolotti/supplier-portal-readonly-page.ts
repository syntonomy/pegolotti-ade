import type { BrowserWindow, Session, WebContents } from 'electron'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import { sameSupplierOrigin, sameSupplierSite } from './supplier-portal-origin'
import { openTemporarySupplierBrowser } from './supplier-preview-browser-state'
import { prepareSupplierPreviewPage } from './supplier-portal-preview-page'
import { registerSupplierReadOnlyRequest } from './supplier-portal-readonly-registry'
import type {
  SupplierPreviewRequestPolicy,
  SupplierReadOnlyPreviewOptions
} from './supplier-portal-preview-requests'

export type SupplierPortalResourcePolicy = (
  url: URL,
  type: Electron.OnBeforeRequestListenerDetails['resourceType']
) => boolean

type PageState = {
  portal: Session
  policy: SupplierPortalPolicy
  lifetime: AbortSignal
  pages: Set<BrowserWindow>
  pending: Map<number, SupplierPreviewRequestPolicy>
  rejectDownload: (event: Electron.Event) => void
  mayNavigate: (url: string) => boolean
  configureBrowser: (session: Session, temporary: boolean) => void
  createWindow: (options: SupplierReadOnlyPreviewOptions, session: Session) => BrowserWindow
  // Hidden-window loads keep the same spacing and pass bounds as HTTP reads.
  pace: <T>(open: () => Promise<T>) => Promise<T>
}

export function openSupplierReadOnlyPage(
  state: PageState,
  ...page: Parameters<typeof openPage> extends [unknown, ...infer Rest] ? Rest : never
): Promise<{ contents: WebContents; close: () => void }> {
  return state.pace(() => openPage(state, ...page))
}

async function openPage(
  state: PageState,
  url: string,
  allowResource: SupplierPortalResourcePolicy,
  signal?: AbortSignal,
  options: SupplierReadOnlyPreviewOptions = {},
  beforeOpen?: (contents: WebContents) => Promise<() => void>
): Promise<{ contents: WebContents; close: () => void }> {
  state.lifetime.throwIfAborted()
  signal?.throwIfAborted()
  if (!state.mayNavigate(url)) {
    throw new Error(`Adresse ${state.policy.name} non autorisée.`)
  }

  const origin = new URL(url).origin
  const origins = [origin, ...(state.policy.resourceOrigins ?? [])]
  const cookieOrigins = options.identity
    ? [origin, new URL(options.identity.authorizeUrl).origin]
    : [origin]
  const browserSession =
    options.enableScripts && !beforeOpen
      ? await openTemporarySupplierBrowser(state.portal, cookieOrigins)
      : state.portal
  if (browserSession !== state.portal) {
    state.configureBrowser(browserSession, true)
  }
  const window = state.createWindow(options, browserSession)
  const contentsId = window.webContents.id
  let observationClosed: (() => void) | undefined
  let unregister: (() => void) | undefined
  const page = prepareSupplierPreviewPage({
    window,
    url,
    supplierName: state.policy.name,
    options,
    signal,
    allowResource: (value, type) => {
      const resource =
        origins.map((candidate) => sameSupplierOrigin(value, candidate)).find(Boolean) ??
        (beforeOpen ? sameSupplierSite(value, state.policy.origin) : null)
      return Boolean(resource && allowResource(resource, type))
    },
    onClosed: () => {
      observationClosed?.()
      unregister?.()
      state.pages.delete(window)
      state.pending.delete(contentsId)
      if (browserSession !== state.portal) {
        browserSession.off('will-download', state.rejectDownload)
        void browserSession.clearStorageData().catch(() => undefined)
      }
    }
  })
  state.pages.add(window)
  state.pending.set(contentsId, page.policy)
  try {
    unregister = registerSupplierReadOnlyRequest(browserSession, contentsId, page.policy)
    signal?.throwIfAborted()
    return await page.open(async () => {
      observationClosed = await beforeOpen?.(window.webContents)
    })
  } catch (error) {
    observationClosed?.()
    if (!window.isDestroyed()) {
      window.destroy()
    }
    throw error
  }
}
