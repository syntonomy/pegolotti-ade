import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { BrowserWindow } from 'electron'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import { renderAnonymousPortalBaseline } from './connector-portal-anonymous-baseline'
import {
  connectorPortalSessionUnverified,
  hasConnectedConnectorPortal,
  openConnectorPortal,
  readConnectorPortalStatus,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'
import { SupplierPortalSession } from './supplier-portal-session'

// Cookies of the connector partition, as the portal's site sets them.
let jar: { domain: string; name: string; value: string; httpOnly?: boolean }[] = []
const profileDirectory = mkdtempSync(join(tmpdir(), 'pegolotti-sign-in-cookies-'))

vi.mock('electron', () => ({
  net: { request: vi.fn() },
  session: { fromPartition: () => ({ cookies: { get: async () => jar.map((c) => ({ ...c })) } }) }
}))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => profileDirectory
}))
vi.mock('./connector-portal-anonymous-baseline', () => ({
  renderAnonymousPortalBaseline: vi.fn()
}))
vi.mock('./supplier-portal-session', async () => ({
  ...(await import('./supplier-portal-origin')),
  SupplierPortalSession: vi.fn()
}))

const origin = 'https://supplier.example.com'
const href = '/?mylogout=1'
const home = `<title>Accueil</title><a href="${href}">Sortir</a>`

// By default the page opens already signed in: no sign-in form, logout link only in a collapsed menu.
function signedInPortal(signIn?: { markupBefore: boolean }) {
  let closed = false
  const sampled: string[] = []
  // A typed sign-in starts on the supplier home, goes to the identity host's form, then lands back home.
  let page = `${origin}/`
  let markup = signIn ? signIn.markupBefore : true
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => closed,
    isLoadingMainFrame: () => false,
    isLoading: () => false,
    getURL: () => page,
    executeJavaScriptInIsolatedWorld: async (_world: number, scripts: Electron.WebSource[]) => {
      sampled.push(page)
      return runInNewContext(scripts[0]?.code ?? '', {
        URL,
        window: { location: new URL(page) },
        document: {
          querySelector: () => (page.startsWith('https://idam.') ? {} : null),
          querySelectorAll: () =>
            markup ? [{ tagName: 'A', getAttribute: () => href, checkVisibility: () => false }] : []
        }
      })
    }
  })
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => closed,
    isVisible: () => !closed,
    close() {
      if (!closed) {
        closed = true
        window.emit('closed')
      }
    }
  })
  vi.mocked(SupplierPortalSession).mockImplementation(function () {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the session ports used by portal onboarding.
    return {
      read: async (url: string) => {
        const page = new Response(home, { headers: { 'content-type': 'text/html' } })
        Object.defineProperty(page, 'url', { value: url })
        return page
      },
      confirmLoginDestination: async () => {},
      takeCapturedSignIn: () => null,
      usesNativeSession: () => true,
      openLogin: async (_returned: () => void, observe?: (value: BrowserWindow) => void) => {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the observer uses only this fixture window's lifecycle and web contents.
        observe?.(window as unknown as BrowserWindow)
        contents.emit('did-finish-load')
      },
      close: window.close
    } as unknown as SupplierPortalSession
  })
  return {
    sampled,
    isClosed: () => closed,
    signIn: () => {
      page = 'https://idam.example.com/login'
      contents.emit('did-finish-load')
    },
    land: (rendered = true) => {
      page = `${origin}/`
      markup = rendered
      contents.emit('did-finish-load')
    }
  }
}

afterEach(() => releaseConnectorPortalsForProfile('anonymous-fixture'))
afterAll(() => rmSync(profileDirectory, { recursive: true, force: true }))

it.each([
  { baseline: { ok: true, signOutMarkup: false }, state: 'connected' },
  { baseline: { ok: true, signOutMarkup: true }, state: 'awaiting-login' },
  { baseline: { ok: false, signOutMarkup: false }, state: 'awaiting-login' }
])('ends in $state when the anonymous render is $baseline', async ({ baseline, state }) => {
  vi.mocked(renderAnonymousPortalBaseline).mockResolvedValue(baseline)
  const page = signedInPortal()
  const taskId = `hidden-sign-out-${baseline.ok}-${baseline.signOutMarkup}`
  await openConnectorPortal({
    profileId: 'anonymous-fixture',
    taskId,
    name: 'Fournisseur',
    origin,
    portal: `${origin}/`,
    isCurrent: () => true,
    onConnected: () => {}
  })
  await vi.waitFor(() => expect(renderAnonymousPortalBaseline).toHaveBeenCalledWith(origin, '/'))
  await vi.waitFor(() => expect(readConnectorPortalStatus('anonymous-fixture', taskId)).toBe(state))
  expect(page.isClosed()).toBe(state === 'connected')
  expect(hasConnectedConnectorPortal('anonymous-fixture', origin)).toBe(state === 'connected')
})

async function signInTyped(
  taskId: string,
  markupBefore: boolean,
  setsCookies = () => {},
  lateMarkup = false
) {
  const page = signedInPortal({ markupBefore })
  await openConnectorPortal({
    profileId: 'anonymous-fixture',
    taskId,
    name: 'Fournisseur',
    origin,
    portal: `${origin}/`,
    isCurrent: () => true,
    onConnected: () => {}
  })
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('anonymous-fixture', taskId)).toBe('awaiting-login')
  )
  // Each page's observation settles before the next navigation replaces its document.
  await vi.waitFor(() => expect(page.sampled).toContain(`${origin}/`))
  await new Promise((resolve) => setImmediate(resolve))
  page.signIn()
  await vi.waitFor(() => expect(page.sampled).toContain('https://idam.example.com/login'))
  await new Promise((resolve) => setImmediate(resolve))
  const checked = vi.spyOn(console, 'info').mockClear()
  // Past the 5 s spacing between checks of an open window, so the landing is checked.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000)
  setsCookies()
  page.land(!lateMarkup)
  await vi.waitFor(() =>
    expect(checked.mock.calls.some(([message]) => /confirmée|non prouvée/.test(message))).toBe(true)
  )
  if (lateMarkup) {
    expect(readConnectorPortalStatus('anonymous-fixture', taskId)).toBe('awaiting-login')
    expect(page.isClosed()).toBe(false)
    clock.mockReturnValue(Date.now() + 10_000)
    page.land()
    await vi.waitFor(() =>
      expect(readConnectorPortalStatus('anonymous-fixture', taskId)).toBe('connected')
    )
  }
  clock.mockRestore()
  return page
}

it('ends connected after an identity-host sign-in on a home without logout markup before', async () => {
  vi.mocked(renderAnonymousPortalBaseline).mockResolvedValue({ ok: false, signOutMarkup: false })
  const page = await signInTyped('typed-sign-in', false)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('anonymous-fixture', 'typed-sign-in')).toBe('connected')
  )
  expect(page.isClosed()).toBe(true)
})

it('keeps the window open on an unproven landing and proves the session once its logout link renders', async () => {
  vi.mocked(renderAnonymousPortalBaseline).mockResolvedValue({ ok: false, signOutMarkup: false })
  const page = await signInTyped('late-markup', false, undefined, true)
  expect(connectorPortalSessionUnverified('anonymous-fixture', 'late-markup')).toBe(false)
  expect(page.isClosed()).toBe(true)
})

const bot = (value: string) => ({ domain: '.example.com', name: 'bot', value, httpOnly: true })
const kept = [
  { domain: 'supplier.example.com', name: 'consent', value: 'yes' },
  { domain: 'idam.example.com', name: 'idp', value: 'account', httpOnly: true }
]
const buyer = (value: string) => ({
  domain: 'supplier.example.com',
  name: 'buyer',
  value,
  httpOnly: true
})
const token = { domain: '.supplier.example.com', name: 'token', value: 'signed', httpOnly: true }

it.each([
  { cookies: 'unchanged', later: [buyer('signed'), token], state: 'connected' },
  { cookies: 'one changed', later: [buyer('other'), token], state: 'awaiting-login' },
  { cookies: 'one removed', later: [token], state: 'awaiting-login' },
  { cookies: 'all removed', later: [], state: 'awaiting-login' }
])(
  'reopening already signed in ends in $state when the sign-in session cookies are $cookies',
  async ({ later, state }) => {
    vi.mocked(renderAnonymousPortalBaseline).mockResolvedValue({ ok: false, signOutMarkup: false })
    jar = [bot('first')]
    await signInTyped('proven-sign-in', false, () => {
      jar = [bot('second'), ...kept, buyer('signed'), token]
    })
    await vi.waitFor(() =>
      expect(readConnectorPortalStatus('anonymous-fixture', 'proven-sign-in')).toBe('connected')
    )
    releaseConnectorPortalsForProfile('anonymous-fixture')
    // After a restart the bot-protection cookie has rotated; consent and identity-host cookies never prove the session.
    jar = [bot('third'), ...kept, ...later]
    const checked = vi.spyOn(console, 'info').mockClear()
    const page = signedInPortal()
    await openConnectorPortal({
      profileId: 'anonymous-fixture',
      taskId: 'reopened',
      name: 'Fournisseur',
      origin,
      portal: `${origin}/`,
      isCurrent: () => true,
      onConnected: () => {}
    })
    await vi.waitFor(() =>
      expect(checked.mock.calls.some(([message]) => /confirmée|non prouvée/.test(message))).toBe(
        true
      )
    )
    expect(readConnectorPortalStatus('anonymous-fixture', 'reopened')).toBe(state)
    expect(page.isClosed()).toBe(state === 'connected')
  }
)
