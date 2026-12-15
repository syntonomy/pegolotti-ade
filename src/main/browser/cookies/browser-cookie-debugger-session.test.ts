import type { Session } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { configureSupplierPortalBrowser } from '../../pegolotti/supplier-portal-browser-policy'
import { openHiddenHelperWindow } from '../hidden-helper-window'
import { openCookieClearStore } from './browser-cookie-clear-store'
import { isCookieDebuggerHelperRequest } from './browser-cookie-debugger-session'

const fixture = vi.hoisted(() => ({ createWindow: vi.fn(), fromId: vi.fn() }))

vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor(options: { webPreferences: { session: unknown } }) {
      return fixture.createWindow(options.webPreferences.session)
    }
  },
  webContents: { fromId: fixture.fromId },
  net: { request: vi.fn() }
}))
vi.mock('../cdp/debugger/electron-debugger-lease', () => ({
  acquireElectronDebugger: () => ({ release() {} })
}))

type Request = Pick<
  Electron.OnBeforeRequestListenerDetails,
  'webContentsId' | 'url' | 'method' | 'resourceType'
>
type Decision = { cancel?: boolean }
let filter: (request: Request, answer: (decision: Decision) => void) => void
let nextId: number

beforeEach(() => {
  nextId = 41
  fixture.fromId.mockReset()
  fixture.createWindow.mockReset().mockImplementation((session: Session) => {
    let destroyed = false
    const contents = {
      id: nextId++,
      session,
      isDestroyed: () => destroyed,
      debugger: { sendCommand: async () => ({ cookies: [] }) }
    }
    const previous = fixture.fromId.getMockImplementation()
    fixture.fromId.mockImplementation((id) => (id === contents.id ? contents : previous?.(id)))
    return {
      webContents: contents,
      destroy: () => {
        destroyed = true
      },
      loadURL: async (url: string) => {
        let decision: Decision | undefined
        filter(
          { webContentsId: contents.id, url, method: 'GET', resourceType: 'mainFrame' },
          (answer) => {
            decision = answer
          }
        )
        if (decision?.cancel !== false) {
          throw new Error('ERR_BLOCKED_BY_CLIENT')
        }
      }
    }
  })
})

function supplierSession(): Session {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this synthetic session supplies the policy handlers; cookie commands use the fake helper.
  const session = {
    setPermissionCheckHandler() {},
    setPermissionRequestHandler() {},
    webRequest: {
      onBeforeRequest: (handler: typeof filter) => {
        filter = handler
      },
      onBeforeSendHeaders() {},
      onHeadersReceived() {}
    },
    clearStorageData: async () => {},
    on() {},
    off() {}
  } as unknown as Session
  configureSupplierPortalBrowser(
    session,
    {
      partition: 'fixture-supplier',
      name: 'Fournisseur fictif',
      origin: 'https://supplier.example',
      loginUrl: 'https://supplier.example/login',
      readUrl: (value) => new URL(value, 'https://supplier.example')
    },
    {
      login: () => undefined,
      checkoutRequests: new Map(),
      readOnlyRequests: new Map(),
      mayNavigate: (url) => new URL(url).origin === 'https://supplier.example',
      allowsLoginChallenges: () => true,
      rejectDownload() {}
    }
  )
  return session
}

it('allows the registered cookie reader through supplier policy only for its own fixed navigation', async () => {
  const otherSession = supplierSession()
  const session = supplierSession()
  const request: Request = {
    webContentsId: 41,
    url: 'data:text/html,<!doctype html><title>cookie-clear</title>',
    method: 'GET',
    resourceType: 'mainFrame'
  }
  const permits = (overrides: Partial<Request> = {}) => {
    let decision: Decision | undefined
    filter({ ...request, ...overrides }, (answer) => {
      decision = answer
    })
    return decision?.cancel === false
  }
  const store = openCookieClearStore(session)
  try {
    expect(await store.readAllCdpCookies()).toEqual([])
    expect(permits()).toBe(true)
    expect(isCookieDebuggerHelperRequest(otherSession, request)).toBe(false)
    expect(permits({ url: 'data:text/html,unrelated' })).toBe(false)
    expect(permits({ url: 'https://foreign.example/payment' })).toBe(false)
    expect(permits({ method: 'POST' })).toBe(false)
    expect(permits({ resourceType: 'subFrame' })).toBe(false)
    expect(permits({ webContentsId: 900 })).toBe(false)

    const otherHelper = openHiddenHelperWindow(session)
    expect(permits({ webContentsId: otherHelper.webContents.id })).toBe(false)
    otherHelper.destroy()
  } finally {
    store.dispose()
  }
  expect(permits()).toBe(false)
})
