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

// macOS keeps its Dock tile; elsewhere the owner needs to know where the app went, once.
function noticeKeptRunning(store: Store): void {
  if (process.platform === 'darwin' || store.getUI().trayMinimizeNoticeShown === true) {
    return
  }
  try {
    new Notification({
      title: desktopProduct.displayName,
      body:
        process.platform === 'win32'
          ? translateMain(
              'tray.minimizeNotice.applicationBody',
              '{{appName}} is still running in the system tray',
              { appName: desktopProduct.displayName }
            )
          : translateMain(
              'tray.backgroundNotice.applicationBody',
              '{{appName}} keeps running in the background. Open it again from your applications.',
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
