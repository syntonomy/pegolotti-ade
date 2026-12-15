import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import {
  openConnectorPortal,
  readConnectorPortalStatus,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'
import { SupplierPortalSession } from './supplier-portal-session'

vi.mock('electron', () => ({ net: { request: vi.fn() } }))
vi.mock('../window/activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => true
}))
vi.mock('./connector-portal-anonymous-baseline', () => ({
  renderAnonymousPortalBaseline: async () => ({ ok: false, signOutMarkup: false })
}))
vi.mock('./supplier-portal-session', async () => ({
  ...(await import('./supplier-portal-origin')),
  SupplierPortalSession: vi.fn()
}))

const origin = 'https://supplier.example.com'
const signedOutLink = '<title>Compte</title><a href="/logout">Déconnexion</a>'
const authenticated = `<body id="my-account">${signedOutLink}<script>var prestashop = {"customer":{"is_logged":true,"email":"compte@example.test"}};</script></body>`
const anonymous = '<form><input type="password" name="password"></form>'

function response(html: string, url = `${origin}/compte`) {
  const result = new Response(html, { headers: { 'content-type': 'text/html' } })
  Object.defineProperty(result, 'url', { value: url })
  return result
}

function portal(proof: Promise<Response> | ((url: string) => Response)) {
  let destroyed = false
  let location = `${origin}/compte`
  let documentId = 0
  const attached = Promise.withResolvers<void>()
  const readStarted = Promise.withResolvers<void>()
  const assets = Promise.withResolvers<void>()
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    isLoadingMainFrame: () => true,
    isLoading: () => true,
    getURL: () => location,
    debugger: {
      isAttached: () => true,
      sendCommand: async (method: string) => {
        if (method === 'Page.getFrameTree') {
          return {
            frameTree: { frame: { id: 'login', loaderId: String(documentId), url: location } }
          }
        }
        if (method === 'Page.createIsolatedWorld') {
          return { executionContextId: 31 }
        }
        if (method === 'Runtime.evaluate') {
          return { result: { value: { challenge: false, signOut: true } } }
        }
        throw new Error('Unsupported fixture command')
      }
    },
    executeJavaScriptInIsolatedWorld: async () => ({ challenge: false, signOut: true })
  })
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => destroyed,
    isVisible: () => false,
    close() {
      if (!destroyed) {
        destroyed = true
        contents.emit('destroyed')
        window.emit('closed')
        assets.reject(Object.assign(new Error('ERR_ABORTED'), { code: 'ERR_ABORTED' }))
      }
    }
  })
  vi.mocked(SupplierPortalSession).mockImplementation(function () {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the session ports used by portal onboarding.
    return {
      read: async (url: string) => {
        readStarted.resolve()
        return typeof proof === 'function' ? proof(url) : proof
      },
      confirmLoginDestination: async (assertCurrent?: () => void) => assertCurrent?.(),
      takeCapturedSignIn: () => null,
      openLogin: async (_returned: () => void, observe?: (value: BrowserWindow) => void) => {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the observer uses only this fixture window's lifecycle and web contents.
        observe?.(window as unknown as BrowserWindow)
        attached.resolve()
        return assets.promise
      },
      close: window.close
    } as unknown as SupplierPortalSession
  })
  return {
    attached: attached.promise,
    readStarted: readStarted.promise,
    ready: () => contents.emit('dom-ready'),
    commit: () => contents.emit('did-navigate', {}, location, 200, 'OK'),
    navigate(path: string) {
      documentId++
      location = new URL(path, origin).href
      contents.emit('did-start-navigation', {
        isMainFrame: true,
        isSameDocument: false,
        url: location
      })
    },
    close: window.close
  }
}

function request(taskId: string, onConnected: () => void) {
  return {
    profileId: 'readiness-fixture',
    taskId,
    name: 'Fournisseur',
    origin,
    portal: `${origin}/compte`,
    isCurrent: () => true,
    onConnected
  }
}

afterEach(() => releaseConnectorPortalsForProfile('readiness-fixture'))

it('confirms the authenticated DOM before assets finish and preserves confirmation after aborted loading', async () => {
  const page = portal(Promise.resolve(response(authenticated)))
  const connected = Promise.withResolvers<void>()
  const opening = openConnectorPortal(request('dom-ready', connected.resolve))
  await page.attached
  page.ready()
  await connected.promise
  await opening
  expect(readConnectorPortalStatus('readiness-fixture', 'dom-ready')).toBe('connected')
})

it('ignores a previous document readiness event until the same-URL reload commits', async () => {
  const page = portal(Promise.resolve(response(authenticated)))
  const connected = Promise.withResolvers<void>()
  const opening = openConnectorPortal(request('commit-required', connected.resolve))
  await page.attached
  page.navigate('/compte')
  page.ready()
  await setImmediate()
  expect(readConnectorPortalStatus('readiness-fixture', 'commit-required')).toBe('opening')
  page.commit()
  page.ready()
  await connected.promise
  await opening
  expect(readConnectorPortalStatus('readiness-fixture', 'commit-required')).toBe('connected')
})

it.each(['/compte', '/autre-compte'])(
  'discards a late HTTP confirmation after navigation to %s',
  async (path) => {
    const proof = Promise.withResolvers<Response>()
    const page = portal(proof.promise)
    let connected = false
    const opening = openConnectorPortal(
      request('stale-document', () => {
        connected = true
      })
    )
    await page.attached
    page.ready()
    await page.readStarted
    page.navigate(path)
    proof.resolve(response(authenticated))
    await setImmediate()
    expect(connected).toBe(false)
    expect(readConnectorPortalStatus('readiness-fixture', 'stale-document')).toBe('awaiting-login')
    page.close()
    await opening
  }
)

it('does not trust a rendered sign-out link when the HTTP account still requires authentication', async () => {
  const page = portal(Promise.resolve(response(anonymous)))
  let connected = false
  const opening = openConnectorPortal(
    request('anonymous', () => {
      connected = true
    })
  )
  await page.attached
  page.ready()
  await page.readStarted
  await setImmediate()
  expect(connected).toBe(false)
  expect(readConnectorPortalStatus('readiness-fixture', 'anonymous')).toBe('awaiting-login')
  page.close()
  await opening
})

it('does not trust a rendered sign-out link without a login seen in the window or an account page', async () => {
  const page = portal(Promise.resolve(response(signedOutLink)))
  let connected = false
  const opening = openConnectorPortal(
    request('sign-out-only', () => {
      connected = true
    })
  )
  await page.attached
  page.ready()
  await page.readStarted
  await setImmediate()
  expect(connected).toBe(false)
  expect(readConnectorPortalStatus('readiness-fixture', 'sign-out-only')).toBe('awaiting-login')
  page.close()
  await opening
})

it('does not take a catch-all account route for a signed-in Odoo account', async () => {
  const reads: string[] = []
  const page = portal((url) => {
    reads.push(new URL(url).pathname)
    return response(signedOutLink, url)
  })
  let connected = false
  const opening = openConnectorPortal(
    request('catch-all-account', () => {
      connected = true
    })
  )
  await page.attached
  page.ready()
  await vi.waitFor(() => expect(reads).toContain('/my/home'))
  await setImmediate()
  expect(connected).toBe(false)
  expect(readConnectorPortalStatus('readiness-fixture', 'catch-all-account')).toBe('awaiting-login')
  page.close()
  await opening
})
