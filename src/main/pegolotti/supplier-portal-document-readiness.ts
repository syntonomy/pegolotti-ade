import type { BrowserWindow } from 'electron'

export function createSupplierPortalDocumentReadiness(window: BrowserWindow) {
  const contents = window.webContents
  let ready = !contents.isLoadingMainFrame()
  let revision = 0
  let awaitingCommit = false
  const navigated = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame) {
      revision++
      ready = ready && event.isSameDocument
      awaitingCommit = awaitingCommit || !event.isSameDocument
    }
  }
  const committed = () => {
    revision++
    awaitingCommit = false
    ready = false
  }
  const loaded = () => {
    ready = !awaitingCommit
  }
  const stop = () => {
    ready = false
    revision++
    contents.off('did-start-navigation', navigated)
    contents.off('did-navigate', committed)
    contents.off('dom-ready', loaded)
    contents.off('did-finish-load', loaded)
  }
  contents.on('did-start-navigation', navigated)
  contents.on('did-navigate', committed)
  contents.on('dom-ready', loaded)
  contents.on('did-finish-load', loaded)
  contents.once('destroyed', stop)
  window.once('closed', stop)
  return () => {
    if (!ready || contents.isDestroyed()) {
      return undefined
    }
    const observed = revision
    const location = contents.getURL()
    return () =>
      ready && revision === observed && !contents.isDestroyed() && contents.getURL() === location
  }
}
