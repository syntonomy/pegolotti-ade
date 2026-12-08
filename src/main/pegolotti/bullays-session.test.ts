import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOdooTestSession } from './odoo-supplier.test-fixture'
import * as oidcMetadata from './supplier-login-oidc-metadata'
import { SupplierPortalSession } from './supplier-portal-session'

type Request = Pick<
  Electron.OnBeforeRequestListenerDetails,
  'method' | 'url' | 'resourceType' | 'webContentsId' | 'initiatorOrigin' | 'frame'
> &
  Partial<Pick<Electron.OnBeforeRequestListenerDetails, 'id'>>

const { beforeRequest, headersReceived, createWindow, request } = vi.hoisted(() => ({
  beforeRequest:
    vi.fn<
      (handle: (request: Request, reply: (result: { cancel: boolean }) => void) => void) => void
    >(),
  headersReceived:
    vi.fn<
      (
        handle: (
          details: Pick<
            Electron.OnHeadersReceivedListenerDetails,
            'webContentsId' | 'resourceType' | 'url' | 'statusCode' | 'responseHeaders'
          >,
          reply: (result: { responseHeaders?: Record<string, string[]> }) => void
        ) => void
      ) => void
    >(),
  createWindow: vi.fn(),
  request: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor() {
      return createWindow()
    }
  },
  net: { request },
  session: {
    fromPartition: () => ({
      setPermissionCheckHandler() {},
      setPermissionRequestHandler() {},
      webRequest: { onBeforeRequest: beforeRequest, onHeadersReceived: headersReceived },
      on() {},
      off() {}
    })
  }
}))

vi.mock('../browser/cdp/screencast/browser-screencast-stream', () => ({
  startBrowserScreencast: async () => ({ done: Promise.resolve(), stop() {} })
}))

function createLoginWindow(id?: number) {
  let destroyed = false
  const window = new EventEmitter()
  const contents = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => destroyed,
    isLoadingMainFrame: () => false,
    getURL: () => '',
    executeJavaScript: async () => false,
    setWindowOpenHandler() {}
  })
  return Object.assign(window, {
    destroy() {
      destroyed = true
      window.emit('closed')
    },
    isDestroyed: () => destroyed,
    loadURL: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    setTitle() {},
    show() {},
    webContents: contents
  })
}

function createPortalRequestClient(unavailable = false) {
  const client = Object.assign(new EventEmitter(), {
    abort: vi.fn(),
    followRedirect: vi.fn(),
    end() {
      if (unavailable) {
        client.emit('error', new Error('Fixture login discovery unavailable'))
      }
    },
    setHeader() {}
  })
  return client
}

function createRequest() {
  const client = createPortalRequestClient()
  const pending: Parameters<typeof client.emit>[] = []
  const emit = client.emit.bind(client)
  let sent = false
  client.emit = (name, ...args) => {
    if (!sent && (name === 'redirect' || name === 'response')) {
      pending.push([name, ...args])
      return true
    }
    return emit(name, ...args)
  }
  client.end = () => {
    sent = true
    for (const event of pending) {
      emit(...event)
    }
  }
  request.mockReturnValue(client)
  return client
}

beforeEach(() => {
  createWindow.mockReset()
  request.mockReset()
  request.mockImplementation(() => createPortalRequestClient(true))
})

describe('BullaysSession login window', () => {
  it('admits document-declared static resources only for the active sign-in window', async () => {
    const portal = 'https://shop.wholesale-example.com'
    const supplier = new SupplierPortalSession('test-profile', {
      partition: 'test-supplier',
      name: 'Test supplier',
      origin: portal,
      loginUrl: portal,
      readUrl: () => null
    })
    const window = createLoginWindow(81)
    createWindow.mockReturnValueOnce(window)
    await supplier.openLogin(() => {})
    const check = beforeRequest.mock.calls.at(-1)![0]
    const headers = headersReceived.mock.calls.at(-1)![0]
    const allows = (
      url: string,
      resourceType: Request['resourceType'],
      method = 'GET',
      webContentsId = 81,
      scope?: Pick<Request, 'initiatorOrigin' | 'frame'>
    ) => {
      const reply = vi.fn()
      check({ url, resourceType, method, webContentsId, ...scope }, reply)
      return reply.mock.calls[0]?.[0].cancel === false
    }
    const csp = {
      'CONTENT-SECURITY-POLICY': [
        "default-src 'self' https://assets.illustration.com https://*.wildcard.com https://127.0.0.1 https://other.illustration.com:443; style-src *; font-src https://fonts.illustration.com",
        'script-src https://scripts.illustration.com https://script.wholesale-example.com https://*.assets.wholesale-example.com'
      ],
      'Content-Security-Policy-Report-Only': ['default-src https://reports.illustration.com']
    }
    const css = 'https://assets.illustration.com/site.css'
    expect(allows(css, 'stylesheet')).toBe(false)
    const reply = vi.fn()
    headers(
      {
        webContentsId: 81,
        resourceType: 'mainFrame',
        url: 'https://foreign.illustration.com/login',
        statusCode: 200,
        responseHeaders: csp
      },
      reply
    )
    expect(allows(css, 'stylesheet')).toBe(false)
    headers(
      {
        webContentsId: 81,
        resourceType: 'mainFrame',
        url: `${portal}/shop`,
        statusCode: 200,
        responseHeaders: csp
      },
      reply
    )
    expect(reply).toHaveBeenLastCalledWith({})
    expect(allows(css, 'stylesheet')).toBe(true)
    expect(allows('https://fonts.illustration.com/portal.woff2', 'font', 'HEAD')).toBe(true)
    expect(allows(css, 'stylesheet', 'GET', 82)).toBe(false)
    expect(allows(css, 'xhr')).toBe(false)
    expect(allows(css, 'script')).toBe(false)
    expect(allows(css, 'stylesheet', 'POST')).toBe(false)
    expect(allows(`${css}?theme=private`, 'stylesheet')).toBe(false)
    expect(allows('https://assets.illustration.com:443/site.css', 'stylesheet')).toBe(false)
    expect(allows('https://other.illustration.com/site.css', 'stylesheet')).toBe(false)
    expect(allows('https://cdn.wildcard.com/site.css', 'stylesheet')).toBe(false)
    expect(allows('https://127.0.0.1/site.css', 'stylesheet')).toBe(false)
    expect(allows('https://scripts.illustration.com/site.css', 'stylesheet')).toBe(false)
    expect(allows('https://reports.illustration.com/site.css', 'stylesheet')).toBe(false)
    expect(allows('https://assets.illustration.com/site.js', 'stylesheet')).toBe(false)
    const script = 'https://script.wholesale-example.com/portal-site?revision=1'
    const frame = { url: `${portal}/shop`, parent: null } as Electron.WebFrameMain
    const scope = { initiatorOrigin: portal, frame }
    expect(allows(script, 'script')).toBe(false)
    expect(allows(script, 'script', 'GET', 81, scope)).toBe(true)
    expect(
      allows('https://north.assets.wholesale-example.com/login.js', 'script', 'GET', 81, scope)
    ).toBe(true)
    expect(allows('https://undeclared.illustration.com/site.js', 'script', 'GET', 81, scope)).toBe(
      false
    )
    expect(allows(script, 'script', 'GET', 82, scope)).toBe(false)
    expect(allows(script, 'script', 'POST', 81, scope)).toBe(false)
    expect(allows(script, 'xhr', 'GET', 81, scope)).toBe(false)
    expect(
      allows(script, 'script', 'GET', 81, {
        ...scope,
        frame: { url: frame.url, parent: frame } as Electron.WebFrameMain
      })
    ).toBe(false)
    expect(allows(`${portal}/next-login`, 'mainFrame')).toBe(true)
    expect(allows(css, 'stylesheet')).toBe(false)
    expect(allows(script, 'script', 'GET', 81, scope)).toBe(false)
    expect(allows(css, 'mainFrame')).toBe(false)
    expect(allows(script, 'mainFrame', 'GET', 81, scope)).toBe(false)
    supplier.close()
  })

  it('allows declared external scripts only inside the active verified identity document', async () => {
    const portal = 'https://shop.wholesale-example.com'
    const issuer = 'https://account.wholesale-example.com'
    const authorization = new URL('/authorize', issuer)
    const fetchIdentity = vi.spyOn(oidcMetadata, 'fetchSupplierLoginOidcMetadata')
    fetchIdentity.mockResolvedValue({
      issuer: new URL(issuer),
      authorization: new URL(authorization),
      token: new URL('/token', issuer),
      jwks: null,
      userinfo: null,
      sessionFrames: [],
      responseTypes: new Set(['id_token token'])
    })
    const supplier = new SupplierPortalSession('test-profile', {
      partition: 'test-supplier',
      name: 'Test supplier',
      origin: portal,
      loginUrl: portal,
      readUrl: () => null
    })
    try {
      createWindow.mockReturnValueOnce(createLoginWindow(91))
      await supplier.openLogin(() => {})
      const check = beforeRequest.mock.calls.at(-1)![0]
      const headers = headersReceived.mock.calls.at(-1)![0]
      const signIn = `${issuer}/sign-in`
      const dependentScript = 'https://assets.incognito-cloud.com/bundle.js'
      const frame = { url: signIn, parent: null } as Electron.WebFrameMain
      const observeSignIn = () =>
        headers(
          {
            webContentsId: 91,
            resourceType: 'mainFrame',
            url: signIn,
            statusCode: 200,
            responseHeaders: {
              'Content-Security-Policy': [
                "script-src 'self' https://assets.incognito-cloud.com/ https://*.unrelated.com"
              ],
              'Content-Security-Policy-Report-Only': ['script-src https://preview.example.net']
            }
          },
          vi.fn()
        )
      const allows = (overrides: Partial<Request> = {}) =>
        new Promise<boolean>((resolve) =>
          check(
            {
              id: 4,
              webContentsId: 91,
              resourceType: 'script',
              url: dependentScript,
              method: 'GET',
              initiatorOrigin: issuer,
              frame,
              ...overrides
            },
            ({ cancel }) => resolve(!cancel)
          )
        )

      observeSignIn()
      expect(await allows()).toBe(false)
      authorization.search = new URLSearchParams({
        client_id: 'retailer',
        scope: 'openid',
        response_type: 'token id_token',
        redirect_uri: `${portal}/`,
        nonce: 'example-nonce'
      }).toString()
      expect(
        await allows({
          url: authorization.href,
          resourceType: 'mainFrame',
          initiatorOrigin: portal,
          frame: { url: portal, parent: null } as Electron.WebFrameMain
        })
      ).toBe(true)
      observeSignIn()
      expect(await allows()).toBe(true)
      expect(await allows({ url: 'https://node.unrelated.com/bundle.js' })).toBe(false)
      expect(await allows({ url: 'https://preview.example.net/bundle.js' })).toBe(false)
      expect(await allows({ webContentsId: 92 })).toBe(false)
      expect(await allows({ method: 'POST' })).toBe(false)
      expect(await allows({ resourceType: 'xhr' })).toBe(false)
      expect(await allows({ resourceType: 'mainFrame' })).toBe(false)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the login filter reads only the fixture frame's url and parent.
      const childFrame = { ...frame, parent: frame } as Electron.WebFrameMain
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the login filter reads only the fixture frame's url and parent.
      const differentFrame = { ...frame, url: `${issuer}/different` } as Electron.WebFrameMain
      expect(await allows({ frame: childFrame })).toBe(false)
      expect(await allows({ frame: differentFrame })).toBe(false)
      expect(await allows({ url: `${portal}/`, resourceType: 'mainFrame' })).toBe(true)
      observeSignIn()
      expect(await allows()).toBe(false)
    } finally {
      fetchIdentity.mockRestore()
      supplier.close()
    }
  })

  it('verifies on user return and ignores disposal or a failed opening', async () => {
    const supplier = createOdooTestSession('test-profile')
    const verify = vi.fn()
    const userWindow = createLoginWindow()
    const failedWindow = createLoginWindow()
    failedWindow.loadURL.mockRejectedValue(new Error('Fixture navigation failure'))
    createWindow
      .mockReturnValueOnce(userWindow)
      .mockReturnValueOnce(failedWindow)
      .mockReturnValueOnce(createLoginWindow())

    const obsolete = vi.fn()
    await supplier.openLogin(obsolete)
    await supplier.openLogin(verify)
    expect(verify).not.toHaveBeenCalled()
    userWindow.destroy()
    expect(verify).toHaveBeenCalledOnce()
    expect(obsolete).not.toHaveBeenCalled()

    await expect(supplier.openLogin(verify)).rejects.toThrow()
    await supplier.openLogin(verify)
    supplier.close()
    expect(verify).toHaveBeenCalledOnce()
  })
})

describe('BullaysSession HTTP reads', () => {
  it('follows a portal redirect and returns the final address without session headers', async () => {
    const client = createRequest()
    const supplier = createOdooTestSession('test-profile')
    const pending = supplier.read('/my/invoices')
    client.emit('redirect', 303, 'GET', 'https://bullays.odoo.com/web/login')
    client.emit(
      'response',
      Object.assign(Readable.from([Buffer.from('<form>Connexion</form>')]), {
        statusCode: 200,
        headers: { 'content-type': 'text/html', 'set-cookie': ['session_id=synthetic'] }
      })
    )
    const result = await pending
    expect(client.followRedirect).toHaveBeenCalledOnce()
    expect(result.url).toBe('https://bullays.odoo.com/web/login')
    expect(result.headers.has('set-cookie')).toBe(false)
    expect(await result.text()).toBe('<form>Connexion</form>')
    supplier.close()
  })

  it('rejects a cross-origin redirect instead of forwarding the authenticated request', async () => {
    const client = createRequest()
    const supplier = createOdooTestSession('test-profile')
    const pending = supplier.read('/my/invoices')
    client.emit('redirect', 302, 'GET', 'https://bullays.odoo.com.example.invalid/my/invoices')
    await expect(pending).rejects.toThrow('Redirection Bullay’s non autorisée.')
    expect(client.followRedirect).not.toHaveBeenCalled()
    expect(client.abort).toHaveBeenCalledOnce()
    supplier.close()
  })

  it('rejects unapproved routes and invoice query strings before sending a request', async () => {
    const supplier = createOdooTestSession('test-profile')
    request.mockClear()
    await expect(supplier.read('/shop/checkout')).rejects.toThrow('Adresse Bullay’s non autorisée.')
    await expect(supplier.read('/my/invoices/39?access_token=synthetic')).rejects.toThrow(
      'Adresse Bullay’s non autorisée.'
    )
    expect(request).not.toHaveBeenCalled()
    const client = createRequest()
    const pending = supplier.read('/my/invoices/39?report_type=pdf&download=true')
    client.emit('redirect', 302, 'GET', 'https://bullays.odoo.com/web/session/logout')
    await expect(pending).rejects.toThrow('Redirection Bullay’s non autorisée.')
    expect(client.followRedirect).not.toHaveBeenCalled()
    supplier.close()
  })
})

describe('BullaysSession catalogue preview', () => {
  it('admits catalogue reads and rejects checkout requests on the authenticated preview window', async () => {
    const supplier = createOdooTestSession('test-profile')
    const window = createLoginWindow()
    const url = 'https://bullays.odoo.com/shop'
    const outerHTML = `<script>odoo.__session_info__ = {"uid":42,"is_public":false};</script>
      <title>Catalogue test</title><main id="products_grid"></main>`
    const sendCommand = vi.fn(async (method: string) =>
      method === 'DOM.getDocument' ? { root: { nodeId: 1 } } : { outerHTML }
    )
    Object.assign(window.webContents, {
      id: 17,
      setBackgroundThrottling() {},
      capturePage: async () => null,
      getURL: () => url,
      isDestroyed: window.isDestroyed,
      isCrashed: () => false,
      debugger: { attach() {}, detach() {}, isAttached: () => false, sendCommand }
    })
    window.loadURL.mockImplementation(async () => {
      window.webContents.emit('did-navigate', {}, url, 200, 'OK')
      window.webContents.emit('dom-ready')
    })
    createWindow.mockReturnValueOnce(window)

    await supplier.openCataloguePreview(
      'e02583fd518f7cd98e22658e9f498081caafa74f35455b22741c1e63c07b33a7'
    )
    const check = (method: string, pathname: string): boolean | undefined => {
      let cancelled: boolean | undefined
      beforeRequest.mock.lastCall?.[0](
        {
          method,
          url: new URL(pathname, url).href,
          resourceType: 'mainFrame',
          webContentsId: 17
        },
        (decision) => {
          cancelled = decision.cancel
        }
      )
      return cancelled
    }
    try {
      expect(check('GET', '/shop')).toBe(false)
      expect(check('POST', '/shop')).toBe(true)
      expect(check('GET', '/shop/cart')).toBe(true)
      expect(check('GET', '/my/home')).toBe(true)
    } finally {
      supplier.close()
    }
  })
})
