import { app, Notification } from 'electron'
import desktopProduct from '../../../shared/distribution/desktop-product'
import { keepsCollectingWhenClosed } from '../../../shared/pegolotti-background-collection'
import { translateMain } from '../../i18n/main-i18n'
import type { Store } from '../../persistence/loading-store/store'
import { mainProcessState as state } from '../main-process-state'
import { shouldQuitWhenAllWindowsClosed } from './window-all-closed-quit-policy'

function pegolottiKeepCollecting(store: Store | null): boolean | null {
  return store?.isPegolottiDesktopProfile() ? keepsCollectingWhenClosed(store.getSettings()) : null
}

// macOS keeps its Dock tile; on Windows the owner needs to know the app went to the tray, once.
function noticeKeptRunning(store: Store): void {
  if (process.platform !== 'win32' || store.getUI().trayMinimizeNoticeShown === true) {
    return
  }
  try {
    new Notification({
      title: desktopProduct.displayName,
      body: translateMain(
        'tray.minimizeNotice.applicationBody',
        '{{appName}} is still running in the system tray',
        { appName: desktopProduct.displayName }
      )
    }).show()
  } catch {
    // Best-effort notice; staying alive must not depend on it.
  }
  store.updateUI({ trayMinimizeNoticeShown: true })
}

export function installWindowAllClosedHandler(): void {
  app.on('window-all-closed', () => {
    const keepCollecting = pegolottiKeepCollecting(state.store)
    // Keep serve RPC alive after disposable windows close; re-trigger macOS quit after renderer buffer-capture deferral.
    if (
      shouldQuitWhenAllWindowsClosed({
        platform: process.platform,
        isQuitting: state.isQuitting,
        isServeMode: state.isServeMode,
        hasOpenedMainWindow: state.hasOpenedMainWindow,
        pegolottiKeepCollecting: keepCollecting
      })
    ) {
      app.quit()
    } else if (keepCollecting && state.store && state.hasOpenedMainWindow && !state.isServeMode) {
      noticeKeptRunning(state.store)
    }
  })
}
