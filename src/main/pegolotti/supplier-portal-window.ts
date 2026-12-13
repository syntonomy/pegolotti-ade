import { BrowserWindow, type Session } from 'electron'
import { markNativeBrowserPopupWindow } from '../browser/guest-lifecycle/popups/presentation/native-browser-popup-windows'
import { installNativeWebEditContextMenu } from '../window/editing/native-web-edit-context-menu'

export type SupplierPortalNavigation = Pick<
  Electron.WebContentsWillFrameNavigateEventParams,
  'url' | 'isMainFrame' | 'frame' | 'initiator'
>

export function createSupplierPortalWindow(
  title: string,
  browserSession: Session,
  mayNavigate: (navigation: SupplierPortalNavigation, priorUrl: string, redirect?: true) => boolean,
  preview?: { enableScripts?: boolean }
): BrowserWindow {
  const window = new BrowserWindow({
    title,
    width: 1040,
    height: 760,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      session: browserSession,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      allowRunningInsecureContent: false,
      webSecurity: true,
      ...(preview
        ? { javascript: preview.enableScripts === true, backgroundThrottling: false }
        : {})
    }
  })
  const contents = window.webContents
  markNativeBrowserPopupWindow(window)
  installNativeWebEditContextMenu(window)
  window.on('page-title-updated', (event) => event.preventDefault())
  const allowsNavigation = (navigation: SupplierPortalNavigation, redirect?: true): boolean => {
    try {
      return (
        !window.isDestroyed() &&
        !contents.isDestroyed() &&
        mayNavigate(navigation, contents.getURL(), redirect)
      )
    } catch {
      return false
    }
  }
  const guardNavigation = (
    event: Electron.Event<SupplierPortalNavigation>,
    redirect?: true
  ): void => {
    if (!allowsNavigation(event, redirect)) {
      event.preventDefault()
    }
  }
  contents.on('will-frame-navigate', (event) => guardNavigation(event))
  contents.on('will-navigate', (event) => guardNavigation(event))
  contents.on('will-redirect', (event) => guardNavigation(event, true))
  contents.setWindowOpenHandler(({ url, referrer, postBody }) => {
    try {
      if (window.isDestroyed() || contents.isDestroyed()) {
        return { action: 'deny' }
      }
      const frame = contents.mainFrame
      if (allowsNavigation({ url, isMainFrame: true, frame, initiator: frame })) {
        void window
          .loadURL(url, {
            httpReferrer: referrer,
            ...(postBody && {
              postData: postBody.data,
              extraHeaders: `Content-Type: ${postBody.contentType}${
                postBody.boundary ? `; boundary=${postBody.boundary}` : ''
              }`
            })
          })
          .catch(() => undefined)
      }
    } catch {
      return { action: 'deny' }
    }
    return { action: 'deny' }
  })
  return window
}
