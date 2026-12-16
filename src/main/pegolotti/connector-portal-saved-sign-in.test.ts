import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import {
  openConnectorPortal,
  readConnectorPortalStatus,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'
import { SupplierPortalSession } from './supplier-portal-session'

vi.mock('electron', () => ({ net: { request: vi.fn() } }))
vi.mock('./supplier-portal-session', () => ({
  sameSupplierOrigin: vi.fn((value: string, origin: string) => {
    const target = URL.parse(value, origin)
    return target?.origin === origin && !target.username && !target.password ? target : null
  }),
  SupplierPortalSession: vi.fn()
}))

const origin = 'https://supplier.example.com'
const signedInHome = `<title>Catalogue</title><a href="/Orders">Commandes</a>
  <a href="/Account/Logout">Déconnexion</a>`
const signIn = { identifier: 'chef@resto.test', password: 'fake-pass' }

function portal(hidden: 'signed_in' | 'no_credentials') {
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    isLoading: () => false,
    getURL: vi.fn(() => `${origin}/Account/Login`),
    executeJavaScriptInIsolatedWorld: vi.fn(async () => ({ challenge: true, signOut: false }))
  })
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    isVisible: () => true,
    close: () => {}
  })
  const read = vi.fn(async () => {
    const page = new Response(signedInHome, { headers: { 'Content-Type': 'text/html' } })
    return Object.defineProperty(page, 'url', { value: `${origin}/` })
  })
  const openLogin = vi.fn(
    async (_returned: () => void, observe?: (value: BrowserWindow) => void) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the observer uses only this fixture window's events and web contents.
      observe?.(window as unknown as BrowserWindow)
      contents.emit('did-finish-load')
    }
  )
  vi.mocked(SupplierPortalSession).mockImplementation(function () {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the session ports used by portal onboarding.
    return {
      read,
      observeRenderedPage: async (target: { url?: string }) => ({
        url: target.url,
        links: [],
        responses: []
      }),
      confirmLoginDestination: async () => {},
      signInAutomatically: async () => hidden,
      takeCapturedSignIn: () => signIn,
      openLogin,
      close: () => {}
    } as unknown as SupplierPortalSession
  })
  return { contents, openLogin }
}

function request(taskId: string) {
  return {
    profileId: 'profile',
    taskId,
    name: 'Supplier',
    origin,
    portal: `${origin}/`,
    isCurrent: () => true,
    onConnected: vi.fn(),
    storedCredential: async () => signIn,
    rememberSignIn: vi.fn(async () => 'saved')
  }
}

afterEach(() => releaseConnectorPortalsForProfile('profile'))

it('signs in with the saved credential without opening the portal window', async () => {
  const { openLogin } = portal('signed_in')
  const input = request('task_saved_sign_in')

  await openConnectorPortal(input)

  expect(readConnectorPortalStatus('profile', input.taskId)).toBe('connected')
  expect(openLogin).not.toHaveBeenCalled()
})

it('remembers the sign-in typed in the portal window only once the session is proven', async () => {
  const { contents, openLogin } = portal('no_credentials')
  const input = request('task_typed_sign_in')

  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('awaiting-login')
  )
  expect(openLogin).toHaveBeenCalledTimes(1)
  expect(input.rememberSignIn).not.toHaveBeenCalled()

  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: true })
  contents.emit('did-finish-load')

  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('connected')
  )
  expect(input.rememberSignIn).toHaveBeenCalledExactlyOnceWith(signIn)
})
