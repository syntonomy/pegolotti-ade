import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { watchConnectorPortalLogin } from './connector-portal-login-watch'

const launch = vi.hoisted(() => ({ background: false }))
vi.mock('../window/activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => launch.background
}))

afterEach(() => {
  vi.useRealTimers()
})

function portal() {
  let visible = false
  let rendered = false
  let location = 'https://orders.example.com/shop'
  const contents = new EventEmitter()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The watcher only uses the event and visibility methods implemented by this test window.
  const window = Object.assign(new EventEmitter(), {
    webContents: Object.assign(contents, { isDestroyed: () => false }),
    isDestroyed: () => false,
    isVisible: () => visible
  }) as unknown as BrowserWindow
  watchConnectorPortalLogin(
    window,
    async () => {
      if (rendered) {
        location = 'https://orders.example.com/account/login'
      }
    },
    () => location.endsWith('/account/login')
  )
  return {
    window,
    contents,
    location: () => location,
    hydrate: () => {
      rendered = true
    },
    show: () => {
      visible = true
      window.emit('show')
    }
  }
}

it('discovers a login rendered after document load while the background window remains hidden', async () => {
  vi.useFakeTimers()
  launch.background = true
  const page = portal()
  page.contents.emit('did-finish-load')
  page.hydrate()
  await vi.runOnlyPendingTimersAsync()
  expect(page.location()).toBe('https://orders.example.com/account/login')
  page.window.emit('closed')
})

it('suspends a normal hidden portal and resumes discovery when its window is shown', async () => {
  vi.useFakeTimers()
  launch.background = false
  const page = portal()
  page.contents.emit('did-finish-load')
  page.hydrate()
  await vi.runOnlyPendingTimersAsync()
  expect(page.location()).toBe('https://orders.example.com/shop')
  page.show()
  await vi.runOnlyPendingTimersAsync()
  expect(page.location()).toBe('https://orders.example.com/account/login')
  page.window.emit('closed')
})
