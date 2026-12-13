import type { BrowserWindow } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'

export function watchConnectorPortalLogin(
  window: BrowserWindow,
  observe: () => Promise<void>,
  complete: () => boolean
): void {
  const contents = window.webContents
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let running = false
  let delay = 900
  let activityAt = Date.now()
  const mayObserve = () => isBackgroundLaunch() || window.isVisible()

  function cancelTimer(): void {
    clearTimeout(timer)
    timer = undefined
  }

  async function sample(): Promise<void> {
    if (
      stopped ||
      running ||
      window.isDestroyed() ||
      !mayObserve() ||
      contents.isDestroyed() ||
      complete()
    ) {
      return
    }
    running = true
    try {
      await observe()
    } finally {
      running = false
      cancelTimer()
      if (
        !stopped &&
        !window.isDestroyed() &&
        mayObserve() &&
        !complete() &&
        Date.now() - activityAt < 90_000
      ) {
        timer = setTimeout(() => void sample(), delay)
        timer.unref()
        delay = Math.min(delay * 2, 15_000)
      }
    }
  }

  const inspect = (): void => {
    activityAt = Date.now()
    delay = 900
    cancelTimer()
    void sample()
  }
  const resume = (): void => {
    activityAt = Date.now()
    delay = 900
    cancelTimer()
    timer = setTimeout(() => void sample(), delay)
    timer.unref()
  }
  const stop = (): void => {
    stopped = true
    cancelTimer()
    contents.off('did-finish-load', inspect)
    contents.off('dom-ready', inspect)
    contents.off('did-navigate-in-page', inspect)
    contents.off('before-input-event', resume)
    window.off('show', inspect)
    window.off('hide', cancelTimer)
  }
  contents.on('did-finish-load', inspect)
  contents.on('dom-ready', inspect)
  contents.on('did-navigate-in-page', inspect)
  contents.on('before-input-event', resume)
  window.on('show', inspect)
  window.on('hide', cancelTimer)
  contents.once('destroyed', stop)
  window.once('closed', stop)
}
