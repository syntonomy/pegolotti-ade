import { beforeEach, expect, it, vi } from 'vitest'
import { SupplierPortalSession } from './supplier-portal-session'

const fixture = vi.hoisted(() => ({
  authenticated: false,
  restore: vi.fn<() => Promise<void>>()
}))

vi.mock('electron', () => ({
  session: { fromPartition: () => ({ off() {} }) }
}))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => '/fixture/profile'
}))
vi.mock('../browser/cookies/session-restore/browser-session-cookie-restore', () => ({
  restoreSupplierPortalSessionCookies: fixture.restore
}))
vi.mock('./supplier-portal-browser-policy', () => ({
  configureSupplierPortalBrowser() {},
  supplierPortalBrowserConfigured: () => true
}))
vi.mock('./supplier-portal-extension-session', () => ({
  SupplierPortalExtensionSession: class {
    provider = undefined
    isBusy = () => false
    close() {}
    requireNativePage() {}
  }
}))
vi.mock('./supplier-login-destination-controller', () => ({
  SupplierLoginDestinationController: class {
    async open() {
      if (!fixture.authenticated) {
        throw new Error('Supplier sign-in opened before restoration')
      }
    }
  }
}))
vi.mock('./supplier-portal-http-request', () => ({
  requestSupplierPortal: async () =>
    new Response('fixture', { status: fixture.authenticated ? 200 : 401 }),
  supplierPortalForm() {},
  supplierPortalJson() {}
}))
vi.mock('./supplier-portal-rendered-markup', () => ({
  readSupplierPortalRenderedMarkup: (
    _path: unknown,
    _policy: unknown,
    _signal: unknown,
    _external: unknown,
    open: (url: string, allow: () => boolean) => Promise<unknown>
  ) => open('https://supplier.example/catalogue', () => true)
}))

let finishRestore: () => void

beforeEach(() => {
  fixture.authenticated = false
  fixture.restore.mockReset()
  fixture.restore.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishRestore = () => {
          fixture.authenticated = true
          resolve()
        }
      })
  )
})

function createSession() {
  return new SupplierPortalSession('fixture-profile', {
    partition: 'fixture-supplier',
    name: 'Fournisseur fictif',
    origin: 'https://supplier.example',
    loginUrl: 'https://supplier.example/login',
    readUrl: (path) => new URL(path, 'https://supplier.example')
  })
}

it('restores authentication before the first native read and sign-in navigation', async () => {
  const session = createSession()
  try {
    const read = session.read('/catalogue')
    const login = session.openLogin(() => {})
    expect(session.isBusy()).toBe(true)
    finishRestore()
    expect((await read).status).toBe(200)
    await login
    expect(session.isBusy()).toBe(false)
  } finally {
    session.close()
  }
})

it.each(['read', 'login', 'checkout', 'page', 'rendered'] as const)(
  'does not start a native %s after closing during restoration',
  async (operation) => {
    const session = createSession()
    const pending =
      operation === 'read'
        ? session.read('/catalogue')
        : operation === 'login'
          ? session.openLogin(() => {})
          : operation === 'checkout'
            ? session.openCheckout({ cartUrl: 'https://supplier.example/cart' }, () => {})
            : operation === 'page'
              ? session.withPage('https://supplier.example/catalogue', async () => undefined)
              : session.readRenderedDocument('/catalogue')
    session.close()
    finishRestore()
    await expect(pending).rejects.toThrow()
    expect(session.isBusy()).toBe(false)
  }
)
