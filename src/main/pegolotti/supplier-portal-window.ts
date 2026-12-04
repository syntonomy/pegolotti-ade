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
  markNativeBrowserPopupWindow(window)
  installNativeWebEditContextMenu(window)
  window.on('page-title-updated', (event) => event.preventDefault())
  const guardNavigation = (
    event: Electron.Event<SupplierPortalNavigation>,
    redirect?: true
  ): void => {
    if (!mayNavigate(event, window.webContents.getURL(), redirect)) {
      event.preventDefault()
    }
  }
  window.webContents.on('will-frame-navigate', (event) => guardNavigation(event))
  window.webContents.on('will-navigate', (event) => guardNavigation(event))
  window.webContents.on('will-redirect', (event) => guardNavigation(event, true))
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return window
}
