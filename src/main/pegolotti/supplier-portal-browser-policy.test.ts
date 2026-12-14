import type { BrowserWindow, Session } from 'electron'
import { expect, it, vi } from 'vitest'
import { configureSupplierPortalBrowser } from './supplier-portal-browser-policy'
import type { SupplierLoginIdentity } from './supplier-login-identity'

vi.mock('electron', () => ({}))

type Request = Electron.OnBeforeRequestListenerDetails

function supplierBrowser(allowsLoginChallenges = () => true, ownerSolvesChallenges = true) {
  let decide: ((details: Request, answer: (response: { cancel: boolean }) => void) => void) | null =
    null
  let sendHeaders:
    | ((
        details: Partial<Electron.OnBeforeSendHeadersListenerDetails>,
        answer: (response: Electron.BeforeSendResponse) => void
      ) => void)
    | null = null
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the policy only registers handlers on this Session surface.
  const browserSession = {
    setPermissionCheckHandler: () => {},
    setPermissionRequestHandler: () => {},
    webRequest: {
      onBeforeRequest: (handler: typeof decide) => {
        decide = handler
      },
      onBeforeSendHeaders: (handler: typeof sendHeaders) => {
        sendHeaders = handler
      },
      onHeadersReceived: () => {}
    },
    clearStorageData: () => Promise.resolve(),
    on: () => {},
    off: () => {}
  } as unknown as Session
  const login = {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the policy reads only the window's webContents id.
    window: { webContents: { id: 7 } } as BrowserWindow,
    onReturn: () => {},
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the policy calls only the identity's request decision.
    identity: { decideRequest: () => undefined } as unknown as SupplierLoginIdentity,
    ...(ownerSolvesChallenges ? { ownerSolvesChallenges: true } : {})
  }
  configureSupplierPortalBrowser(
    browserSession,
    {
      partition: 'fixture',
      name: 'Fournisseur fictif',
      origin: 'https://shop.fournisseur.fr',
      loginUrl: 'https://shop.fournisseur.fr/',
      readUrl: () => null
    },
    {
      login: () => login,
      checkoutRequests: new Map(),
      readOnlyRequests: new Map(),
      mayNavigate: (url) => URL.parse(url)?.origin === 'https://shop.fournisseur.fr',
      allowsLoginChallenges,
      rejectDownload: () => {}
    }
  )
  const request = (request: Partial<Request>) => {
    let cancel: boolean | undefined
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the policy reads only these request fields.
    decide!({ id: 1, method: 'GET', webContentsId: 7, ...request } as Request, (response) => {
      cancel = response.cancel
    })
    return cancel
  }
  const headers = (requestHeaders: Record<string, string>) => {
    let cancel: boolean | undefined
    sendHeaders!({ requestHeaders }, (response) => {
      cancel = response.cancel
    })
    return cancel
  }
  return Object.assign(request, { headers })
}

it('lets the interactive login window render assets from any HTTPS origin', () => {
  const request = supplierBrowser()
  expect(
    request({ url: 'https://cdn.autre-domaine.example/app.css?v=3', resourceType: 'stylesheet' })
  ).toBe(false)
  expect(request({ url: 'https://images.cdn.example/logo.png', resourceType: 'image' })).toBe(false)
  expect(
    request({
      url: 'https://cdn.autre-domaine.example/app.css?v=3',
      resourceType: 'stylesheet',
      webContentsId: 8
    })
  ).toBe(true)
  expect(
    request({ url: 'https://api.cdn.example/track', resourceType: 'xhr', method: 'POST' })
  ).toBe(true)
  expect(request({ url: 'https://autre-domaine.example/', resourceType: 'mainFrame' })).toBe(true)
})

it('lets the owner solve known captchas in the login window only, never Google sign-in', () => {
  const request = supplierBrowser()
  const challenges: Partial<Request>[] = [
    { url: 'https://www.google.com/recaptcha/api2/anchor?k=site', resourceType: 'subFrame' },
    {
      url: 'https://www.google.com/recaptcha/api2/reload?k=site',
      resourceType: 'xhr',
      method: 'POST'
    },
    { url: 'https://api.hcaptcha.com/checkcaptcha/site', resourceType: 'xhr', method: 'POST' },
    {
      url: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/flow',
      resourceType: 'xhr',
      method: 'POST'
    }
  ]
  for (const challenge of challenges) {
    expect(request(challenge)).toBe(false)
    expect(request({ ...challenge, webContentsId: 8 })).toBe(true)
  }
  expect(
    request({ url: 'https://accounts.google.com/o/oauth2/v2/auth', resourceType: 'subFrame' })
  ).toBe(true)
  expect(
    request({ url: 'https://www.google.com/recaptcha/api2/anchor', resourceType: 'mainFrame' })
  ).toBe(true)
  const hcaptcha: Partial<Request> = {
    url: 'https://api.hcaptcha.com/checkcaptcha/site',
    resourceType: 'xhr',
    method: 'POST'
  }
  expect(supplierBrowser(() => false)(hcaptcha)).toBe(true)
  expect(supplierBrowser(() => true, false)(hcaptcha)).toBe(true)
})

it('refuses service worker scripts so no worker can relay requests outside the window guards', () => {
  const { headers } = supplierBrowser()
  expect(headers({ 'Service-Worker': 'script', Accept: '*/*' })).toBe(true)
  expect(headers({ Accept: 'text/html' })).toBe(false)
})
