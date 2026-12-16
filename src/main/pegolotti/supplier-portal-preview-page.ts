import type { BrowserWindow, WebContents } from 'electron'
import { acquireElectronDebugger } from '../browser/cdp/debugger/electron-debugger-lease'
import { sendGuestCdpCommand } from '../browser/cdp/debugger/guest-cdp-command'
import {
  canOpenSupplierPreviewFrame,
  createSupplierPreviewRequestGuard,
  loadSupplierPreviewDocument,
  type SupplierPreviewRequestPolicy,
  type SupplierReadOnlyPreviewOptions
} from './supplier-portal-preview-requests'
import {
  createSupplierObservationRequestGuard,
  supplierObservationNavigable
} from './supplier-portal-observation-requests'

const readOnlyPageLifetimeMs = 45_000
type PortalRequestDetails = Electron.OnBeforeRequestListenerDetails

export function prepareSupplierPreviewPage({
  window,
  url,
  supplierName,
  options,
  allowResource,
  signal,
  onClosed
}: {
  window: BrowserWindow
  url: string
  supplierName: string
  options: SupplierReadOnlyPreviewOptions
  allowResource: (url: string, type: PortalRequestDetails['resourceType']) => boolean
  signal?: AbortSignal
  onClosed: () => void
}): {
  policy: SupplierPreviewRequestPolicy
  open: (beforeOpen?: () => Promise<void>) => Promise<{ contents: WebContents; close: () => void }>
} {
  const contents = window.webContents
  const identity = options.enableScripts ? options.identity : undefined
  let documentUrl = options.enableScripts ? 'about:blank' : url
  let releaseDebugger: (() => void) | undefined
  const close = (): void => {
    if (!window.isDestroyed()) {
      window.destroy()
    }
  }
  const timeout = setTimeout(close, readOnlyPageLifetimeMs)
  const { observation } = options
  const policy: SupplierPreviewRequestPolicy = {
    temporaryStorage: options.enableScripts === true,
    frameSources: identity?.frameSources ?? [],
    ...(observation
      ? {
          // The page runs as in a browser; forms and plugins stay closed, and workers too:
          // their requests carry no window id and would escape the order and payment guard.
          documentPolicy: "worker-src 'none'; object-src 'none'; form-action 'none'",
          allows: createSupplierObservationRequestGuard(observation)
        }
      : {
          allows: createSupplierPreviewRequestGuard({
            storefront: url,
            activeDocument: () => documentUrl,
            sessionReuseUrl: options.enableScripts ? options.sessionReuseUrl : undefined,
            identity,
            allowResource
          })
        })
  }
  const blockNavigation = (event: Electron.Event<{ isMainFrame: boolean; url: string }>): void => {
    if (observation) {
      // Frames follow the request guard; the main frame never opens a write, sign-out or validation.
      if (event.isMainFrame && !supplierObservationNavigable(event.url)) {
        observation.onBlocked?.({
          reason: event.url.startsWith('https:') ? 'side-effect-path' : 'scheme',
          method: 'GET',
          url: event.url,
          type: 'mainFrame'
        })
        event.preventDefault()
      }
      return
    }
    if (
      event.isMainFrame ||
      documentUrl !== url ||
      !canOpenSupplierPreviewFrame(identity, event.url)
    ) {
      event.preventDefault()
    }
  }
  contents.on('will-frame-navigate', blockNavigation)
  contents.on('will-redirect', blockNavigation)
  window.once('closed', () => {
    clearTimeout(timeout)
    releaseDebugger?.()
    signal?.removeEventListener('abort', close)
    onClosed()
  })
  signal?.addEventListener('abort', close, { once: true })
  return {
    policy,
    open: async (beforeOpen) => {
      try {
        if (options.enableScripts) {
          // The debugger attaches to the native renderer before the portal opens.
          await window.loadURL(documentUrl)
          signal?.throwIfAborted()
          releaseDebugger = acquireElectronDebugger(contents).release
          await sendGuestCdpCommand(contents, 'Network.setBypassServiceWorker', { bypass: true })
          if (options.documentStartScript) {
            await sendGuestCdpCommand(contents, 'Page.enable')
            await sendGuestCdpCommand(contents, 'Page.addScriptToEvaluateOnNewDocument', {
              source: options.documentStartScript
            })
          }
          documentUrl = url
        }
        signal?.throwIfAborted()
        await beforeOpen?.()
        signal?.throwIfAborted()
        await loadSupplierPreviewDocument(window, url, supplierName, options)
        signal?.throwIfAborted()
        return { contents, close }
      } catch (error) {
        close()
        throw error
      }
    }
  }
}
