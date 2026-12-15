import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { renderAnonymousPortalBaseline } from './connector-portal-anonymous-baseline'
import {
  hasConnectedConnectorPortal,
  openConnectorPortal,
  readConnectorPortalStatus,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'
import { SupplierPortalSession } from './supplier-portal-session'

vi.mock('electron', () => ({ net: { request: vi.fn() } }))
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
    land: () => {
      page = `${origin}/`
      markup = true
      contents.emit('did-finish-load')
    }
  }
}

afterEach(() => releaseConnectorPortalsForProfile('anonymous-fixture'))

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

it.each([
  { markupBefore: false, state: 'connected' },
  { markupBefore: true, state: 'awaiting-login' }
])(
  'ends in $state after an identity-host sign-in when the home had logout markup before: $markupBefore',
  async ({ markupBefore, state }) => {
    vi.mocked(renderAnonymousPortalBaseline).mockResolvedValue({ ok: false, signOutMarkup: false })
    const page = signedInPortal({ markupBefore })
    const taskId = `typed-sign-in-${markupBefore}`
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
    const unproven = vi.spyOn(console, 'info').mockClear()
    // Past the 5 s spacing between checks of an open window, so the landing is checked.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000)
    page.land()
    const outcome = state === 'connected' ? 'confirmée' : 'non prouvée'
    await vi.waitFor(() =>
      expect(unproven.mock.calls.some(([message]) => String(message).includes(outcome))).toBe(true)
    )
    await vi.waitFor(() =>
      expect(readConnectorPortalStatus('anonymous-fixture', taskId)).toBe(state)
    )
    expect(page.isClosed()).toBe(state === 'connected')
    clock.mockRestore()
  }
)
