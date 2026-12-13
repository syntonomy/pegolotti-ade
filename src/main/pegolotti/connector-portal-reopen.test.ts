import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { SupplierLoginDestinationController } from './supplier-login-destination-controller'
import type { SupplierPortalLogin } from './supplier-portal-browser-policy'
import { SupplierPortalSession } from './supplier-portal-session'
import {
  openConnectorPortal,
  readConnectorPortalStatus,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'

vi.mock('electron', () => ({ net: {} }))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => '/tmp/fictional-portal-profile'
}))
vi.mock('../window/activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => false,
  isWindowlessLaunch: () => false,
  showWindowWithoutStealingFocus: (window: BrowserWindow) => window.show()
}))
vi.mock('./supplier-portal-session', async () => ({
  ...(await import('./supplier-portal-origin')),
  SupplierPortalSession: vi.fn()
}))

it.each([{ abortInitialLoad: false }, { abortInitialLoad: true }])(
  'reopens the pending native OTP document without replacement after initial load abort=$abortInitialLoad',
  async ({ abortInitialLoad }) => {
    const origin = 'https://supplier.example.com'
    const entered = Promise.withResolvers<void>()
    const assets = Promise.withResolvers<void>()
    let visible = false
    let minimized = false
    let focused = false
    let destroyed = false
    let document = { url: 'about:blank', otp: '' }
    const contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => destroyed,
      isLoadingMainFrame: () => true,
      getURL: () => document.url
    })
    const window = Object.assign(new EventEmitter(), {
      webContents: contents,
      isDestroyed: () => destroyed,
      isVisible: () => visible,
      isMinimized: () => minimized,
      setTitle: () => {},
      show: () => {
        visible = true
      },
      restore: () => {
        minimized = false
      },
      focus: () => {
        focused = true
      },
      loadURL: (url: string) => {
        document = { url, otp: '' }
        window.emit('ready-to-show')
        entered.resolve()
        return assets.promise
      },
      close: () => {
        destroyed = true
        visible = false
        contents.emit('destroyed')
        window.emit('closed')
        assets.resolve()
      },
      destroy: () => window.close()
    })
    const selection = vi
      .spyOn(SupplierLoginDestinationController.prototype, 'select')
      .mockResolvedValue(`${origin}/auth/${abortInitialLoad ? 'login' : 'otp'}`)
    vi.mocked(SupplierPortalSession).mockImplementation(function (profileId, policy) {
      const lifetime = new AbortController()
      const controller = new SupplierLoginDestinationController(profileId, policy, lifetime.signal)
      let login: SupplierPortalLogin | undefined
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture supplies the native login controller ports used by onboarding.
      return {
        openLogin: (onReturn: () => void, observe?: (value: BrowserWindow) => void) =>
          controller.open({
            current: () => login,
            assign: (value) => {
              login = value
            },
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only this in-memory window's implemented lifecycle and presentation ports are used.
            createWindow: () => window as unknown as BrowserWindow,
            onReturn,
            observe
          }),
        close: () => {
          lifetime.abort()
          window.close()
        }
      } as unknown as SupplierPortalSession
    })
    const request = {
      profileId: 'reopen-fixture',
      taskId: 'otp-reopen',
      name: 'Fournisseur',
      origin,
      portal: `${origin}/`,
      isCurrent: () => true,
      onConnected: () => {}
    }
    const opening = openConnectorPortal(request)
    try {
      await entered.promise
      if (abortInitialLoad) {
        contents.emit('did-start-navigation', {
          isMainFrame: true,
          isSameDocument: false,
          url: `${origin}/auth/otp`
        })
        document = { url: `${origin}/auth/otp`, otp: '' }
        contents.emit('did-navigate', {}, document.url, 200, 'OK')
      }
      document.otp = '819204'
      const waitingDocument = document
      if (abortInitialLoad) {
        assets.reject(
          Object.assign(new Error('net::ERR_ABORTED'), { code: 'ERR_ABORTED', errno: -3 })
        )
        await opening
        expect(window.isDestroyed()).toBe(false)
        expect(document).toBe(waitingDocument)
      }
      visible = false
      minimized = true
      focused = false
      window.emit('hide')
      window.emit('blur')
      await openConnectorPortal(request)
      expect({ visible, minimized, focused }).toEqual({
        visible: true,
        minimized: false,
        focused: true
      })
      expect(document).toBe(waitingDocument)
      expect(document).toEqual({ url: 'https://supplier.example.com/auth/otp', otp: '819204' })
      expect(readConnectorPortalStatus('reopen-fixture', 'otp-reopen')).toBe('opening')
    } finally {
      releaseConnectorPortalsForProfile('reopen-fixture')
      assets.resolve()
      await opening
      selection.mockRestore()
    }
  }
)
