import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { closeSupplierLoginWhenSignedIn } from './supplier-login-completion'

const page = vi.hoisted(() => ({ flags: { challenge: false, signOut: false } }))
vi.mock('../window/activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => false
}))
vi.mock('./supplier-portal-isolated-script', () => ({
  readSupplierPortalIsolatedScript: async () => page.flags
}))

afterEach(() => {
  vi.useRealTimers()
})

function loginWindow() {
  let location = 'https://shop.example/'
  const close = vi.fn()
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => location,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The login closer only uses the events, location and close methods implemented by this test window.
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    isVisible: () => true,
    close
  }) as unknown as BrowserWindow
  closeSupplierLoginWhenSignedIn(window, 'https://shop.example')
  return {
    close,
    async load(url: string, flags: typeof page.flags) {
      page.flags = flags
      location = url
      contents.emit('did-navigate')
      contents.emit('did-finish-load')
      await vi.advanceTimersByTimeAsync(0)
    }
  }
}

it('closes the daily login window once a supplier page follows the sign-in form', async () => {
  vi.useFakeTimers()
  const login = loginWindow()
  await login.load('https://shop.example/', { challenge: false, signOut: false })
  await login.load('https://shop.example/Account/Login', { challenge: true, signOut: false })
  await login.load('https://sso.example/next', { challenge: false, signOut: false })
  expect(login.close).not.toHaveBeenCalled()
  await login.load('https://shop.example/Home/PasserCommande', { challenge: false, signOut: false })
  expect(login.close).toHaveBeenCalledOnce()
})

it('leaves a window that opens already signed in to the owner', async () => {
  vi.useFakeTimers()
  const login = loginWindow()
  await login.load('https://shop.example/Home/SelectClient', { challenge: false, signOut: true })
  expect(login.close).not.toHaveBeenCalled()
})
