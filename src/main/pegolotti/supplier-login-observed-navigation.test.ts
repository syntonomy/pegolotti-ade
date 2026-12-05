import { expect, it } from 'vitest'
import { SupplierLoginObservedNavigation } from './supplier-login-observed-navigation'

const portal = 'https://orders.example.com'
function request(
  url: string,
  source = portal,
  method = 'GET'
): Electron.OnBeforeRequestListenerDetails {
  return {
    id: 7,
    url,
    method,
    initiatorOrigin: source,
    resourceType: 'mainFrame',
    referrer: '',
    timestamp: 0,
    uploadData: []
  }
}

it('admits only the observed public same-site server login and its commercial return', async () => {
  const login = new SupplierLoginObservedNavigation(
    portal,
    new AbortController().signal,
    async (url) => url.hostname === 'identity.example.com'
  )
  const first = request(
    'https://identity.example.com/authorize/start?response_type=code&client_id=web'
  )
  expect(await login.decideRequest(first, portal)).toBe(true)
  expect(login.activeOrigin()).toBe('https://identity.example.com')
  expect(
    login.decideRequest(
      request('https://identity.example.com/web/signin', 'https://identity.example.com', 'POST'),
      'https://identity.example.com'
    )
  ).toBe(true)
  expect(
    login.decideRequest(
      request(`${portal}/return?code=synthetic`, 'https://identity.example.com'),
      'https://identity.example.com'
    )
  ).toBe(true)
  expect(
    login.decideRequest(
      request('https://other.example.com/return', 'https://identity.example.com'),
      'https://identity.example.com'
    ) ?? false
  ).toBe(false)
  expect(
    login.decideRequest(
      request('https://unobserved.example.com/signin', 'https://identity.example.com'),
      'https://identity.example.com'
    ) ?? false
  ).toBe(false)
  expect(login.decideRequest(request('https://identity.example.net/signin'), portal) ?? false).toBe(
    false
  )
})

it('does not downgrade PKCE, follow unobserved initiators, or admit a cancelled DNS check', async () => {
  const scope = new AbortController()
  let finish!: (value: boolean) => void
  const pending = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  const login = new SupplierLoginObservedNavigation(portal, scope.signal, async () => pending)
  const target = 'https://identity.example.com/authorize?response_type=code&client_id=web'
  expect(
    login.decideRequest(
      request(target, 'https://unknown.example.com'),
      'https://unknown.example.com'
    ) ?? false
  ).toBe(false)
  expect(login.decideRequest(request(`${target}&code_challenge=invalid`), portal) ?? false).toBe(
    false
  )
  const decision = login.decideRequest(request(target), portal)
  scope.abort()
  finish(true)
  expect(await decision).toBe(false)
  expect(login.activeOrigin()).toBeUndefined()
})
