import { describe, expect, it, vi } from 'vitest'
import { SupplierLoginIdentity } from './supplier-login-identity'
import { readSupplierLoginOidcMetadata } from './supplier-login-oidc-metadata'

const portal = 'https://wholesale.example.com'
const provider = 'https://accounts.example.net'
const discovery = new URL(`${provider}/identity/.well-known/openid-configuration`)
const callback = `${portal}/login/return`
const documentHeaders = {
  'Content-Security-Policy': [
    `connect-src 'self' ${provider}`,
    'default-src https://assets.example.org'
  ],
  'Content-Security-Policy-Report-Only': ['connect-src https://report-only.example.net']
}
const metadataDocument = {
  issuer: `${provider}/identity`,
  authorization_endpoint: `${provider}/identity/authorize`,
  token_endpoint: `${provider}/identity/token`,
  jwks_uri: `${provider}/identity/jwks`,
  userinfo_endpoint: `${provider}/identity/userinfo`,
  check_session_iframe: `${provider}/identity/check_session_iframe`,
  response_types_supported: ['code', 'id_token token']
}
const state = 'c85ed7fe93a14ff6aab71a985b91f3cd'
const code = 'synthetic-one-use-code'

function authorize(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    response_type: 'code',
    scope: 'openid profile',
    client_id: 'supplier-browser',
    redirect_uri: callback,
    code_challenge_method: 'S256',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    state,
    ...overrides
  })
  return `${metadataDocument.authorization_endpoint}?${params.toString()}`
}

function request(
  url: string,
  resourceType: Electron.OnBeforeRequestListenerDetails['resourceType'],
  init: Partial<Electron.OnBeforeRequestListenerDetails> = {}
) {
  return {
    url,
    resourceType,
    method: 'GET',
    id: 1,
    initiatorOrigin: portal,
    referrer: '',
    timestamp: 0,
    uploadData: [],
    ...init
  }
}

describe('interactive supplier identity', () => {
  it('discovers a same-site provider declared by a wildcard without admitting unrelated traffic', async () => {
    const issuer = 'https://login.example.com'
    const load = vi.fn().mockResolvedValue({
      issuer: new URL(issuer),
      authorization: new URL('/authorize', issuer),
      token: new URL('/token', issuer),
      jwks: null,
      userinfo: null,
      sessionFrames: [],
      responseTypes: new Set(['code'])
    })
    const identity = new SupplierLoginIdentity(portal, new AbortController().signal, load)
    identity.observePortal({
      'Content-Security-Policy': [
        "connect-src 'self' https://*.example.com https://*.unrelated.net"
      ]
    })
    const allows = async (...args: Parameters<typeof request>) =>
      (await identity.decideRequest(request(...args))) === true
    expect(await allows(`${issuer}/.well-known/openid-configuration`, 'xhr')).toBe(true)
    expect(await allows(`${issuer}/ordinary`, 'xhr')).toBe(false)
    expect(await allows('https://example.com/.well-known/openid-configuration', 'xhr')).toBe(false)
    expect(await allows('https://id.unrelated.net/.well-known/openid-configuration', 'xhr')).toBe(
      false
    )
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('derives endpoints only from an HTTPS discovery document for its own issuer', () => {
    expect(readSupplierLoginOidcMetadata(discovery, metadataDocument)?.token.href).toBe(
      'https://accounts.example.net/identity/token'
    )
    expect(
      readSupplierLoginOidcMetadata(discovery, {
        ...metadataDocument,
        issuer: 'https://accounts.example.net/different-issuer'
      })
    ).toBeNull()
    expect(
      readSupplierLoginOidcMetadata(discovery, {
        ...metadataDocument,
        token_endpoint: 'https://unknown.example.net/identity/token'
      })
    ).toBeNull()
  })

  it('admits session checks only as unparameterized subframes of a verified issuer', async () => {
    const metadata = readSupplierLoginOidcMetadata(discovery, metadataDocument)
    const load = vi.fn().mockResolvedValue(metadata)
    const identity = new SupplierLoginIdentity(portal, new AbortController().signal, load)
    identity.observePortal(documentHeaders)
    const allows = async (...args: Parameters<typeof request>) =>
      (await identity.decideRequest(request(...args))) === true
    const cookieFrame = `${provider}/identity/check_cookie_iframe`
    expect(await allows(cookieFrame, 'subFrame')).toBe(false)
    expect(await allows(discovery.href, 'xhr')).toBe(true)
    expect(await allows(metadataDocument.check_session_iframe, 'subFrame')).toBe(true)
    expect(await allows(cookieFrame, 'subFrame')).toBe(true)
    expect(await allows(`${cookieFrame}?extra=1`, 'subFrame')).toBe(false)
    expect(await allows(`${cookieFrame}#extra`, 'subFrame')).toBe(false)
    expect(await allows(cookieFrame, 'mainFrame')).toBe(false)
    expect(await allows(cookieFrame, 'xhr')).toBe(false)
    expect(await allows(cookieFrame, 'subFrame', { method: 'POST' })).toBe(false)
    expect(await allows(cookieFrame, 'subFrame', { initiatorOrigin: provider })).toBe(false)
    expect(await allows(`${provider}/different/check_cookie_iframe`, 'subFrame')).toBe(false)
    const navigation = { url: cookieFrame, isMainFrame: false, frame: null }
    expect(identity.allowsNavigation(navigation, portal)).toBe(true)
    expect(identity.allowsNavigation({ ...navigation, isMainFrame: true }, portal)).toBe(false)
    expect(
      readSupplierLoginOidcMetadata(discovery, {
        ...metadataDocument,
        check_session_iframe: 'https://unrelated.example.org/identity/check_session_iframe'
      })?.sessionFrames
    ).toEqual([])
  })

  it('opens a direct same-site fragment login only after verifying its provider and portal return', async () => {
    const issuer = 'https://login.example.com'
    const discoveryUrl = new URL(`${issuer}/.well-known/openid-configuration`)
    const endpoint = `${issuer}/identity/authorize`
    const tokenEndpoint = `${issuer}/identity/token`
    const metadata = readSupplierLoginOidcMetadata(discoveryUrl, {
      issuer,
      authorization_endpoint: endpoint,
      token_endpoint: tokenEndpoint,
      response_types_supported: ['code', 'id_token token']
    })
    const scope = new AbortController()
    const load = vi.fn().mockResolvedValue(metadata)
    const identity = new SupplierLoginIdentity(portal, scope.signal, load)
    const makeUrl = (overrides: Record<string, string> = {}) =>
      `${endpoint}?${new URLSearchParams({
        redirect_uri: `${portal}/`,
        client_id: 'supplier-browser',
        response_type: 'token id_token',
        scope: 'openid profile',
        nonce: 'nonce6',
        ...overrides
      })}`
    const allows = async (...args: Parameters<typeof request>) =>
      (await identity.decideRequest(request(...args))) === true
    const navigation = { url: makeUrl(), isMainFrame: true, frame: null }
    expect(identity.allowsNavigation(navigation, portal)).toBe(true)
    expect(identity.allowsNavigation({ ...navigation, isMainFrame: false }, portal)).toBe(false)
    expect(await allows(makeUrl(), 'subFrame')).toBe(false)
    expect(await allows(makeUrl(), 'mainFrame', { method: 'POST' })).toBe(false)
    expect(await allows(makeUrl({ response_mode: 'form_post' }), 'mainFrame')).toBe(false)
    expect(await allows(makeUrl({ nonce: '' }), 'mainFrame')).toBe(false)
    expect(await allows(makeUrl({ redirect_uri: 'https://other.example.com/' }), 'mainFrame')).toBe(
      false
    )
    expect(await allows(makeUrl({ redirect_uri: `${portal}/?other=1` }), 'mainFrame')).toBe(false)
    expect(await allows(makeUrl().replace(issuer, provider), 'mainFrame')).toBe(false)
    expect(await allows(makeUrl(), 'mainFrame', { initiatorOrigin: issuer })).toBe(false)
    expect(load).not.toHaveBeenCalled()
    expect(await allows(makeUrl().replace('/identity/authorize?', '/other?'), 'mainFrame')).toBe(
      false
    )
    expect(await allows(makeUrl(), 'mainFrame', { id: 2 })).toBe(true)
    expect(load).toHaveBeenCalledExactlyOnceWith(portal, discoveryUrl, scope.signal)
    expect(
      await allows(`${issuer}/identity/login`, 'mainFrame', {
        method: 'POST',
        initiatorOrigin: issuer
      })
    ).toBe(true)
    expect(
      await allows(`${portal}/different#mock-return`, 'mainFrame', { initiatorOrigin: issuer })
    ).toBe(false)
    expect(
      await allows(`${portal}/?wrong=1#mock-return`, 'mainFrame', { initiatorOrigin: issuer })
    ).toBe(false)
    expect(await allows(`${portal}/#opaque-return`, 'mainFrame', { initiatorOrigin: issuer })).toBe(
      true
    )
    expect(await allows(`${portal}/#replay`, 'mainFrame', { initiatorOrigin: issuer })).toBe(false)
    expect(await allows(tokenEndpoint, 'xhr', { method: 'POST' })).toBe(false)
  })

  it('binds portal navigation, callback, and one PKCE exchange to declared provider metadata', async () => {
    const metadata = readSupplierLoginOidcMetadata(discovery, metadataDocument)
    const scope = new AbortController()
    const load = vi.fn().mockResolvedValue(metadata)
    const identity = new SupplierLoginIdentity(portal, scope.signal, load)
    const allows = async (...args: Parameters<typeof request>) =>
      (await identity.decideRequest(request(...args))) === true
    identity.observePortal(documentHeaders)

    expect(await allows(authorize(), 'mainFrame')).toBe(false)
    expect(
      await allows('https://report-only.example.net/.well-known/openid-configuration', 'xhr')
    ).toBe(false)
    expect(await allows(`${discovery.href}?other=1`, 'xhr')).toBe(false)
    expect(
      await allows(discovery.href, 'xhr', { initiatorOrigin: 'https://unrelated.example.org' })
    ).toBe(false)
    expect(await allows(discovery.href, 'xhr')).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(
      await allows(
        authorize({ redirect_uri: 'https://unknown.example.org/login/return' }),
        'mainFrame'
      )
    ).toBe(false)
    expect(await allows(authorize({ code_challenge_method: 'plain' }), 'mainFrame')).toBe(false)
    expect(await allows(authorize(), 'subFrame')).toBe(false)
    expect(await allows(`${provider}/identity/login`, 'mainFrame')).toBe(false)

    expect(await allows(authorize(), 'mainFrame')).toBe(true)
    expect(await allows(`${provider}/identity/login`, 'mainFrame')).toBe(true)
    expect(await allows(`${provider}/identity/login`, 'mainFrame', { method: 'POST' })).toBe(false)
    expect(
      await allows(`${provider}/identity/login`, 'mainFrame', {
        method: 'POST',
        initiatorOrigin: provider
      })
    ).toBe(true)

    expect(
      await allows(`${callback}?state=wrong&code=${code}`, 'mainFrame', {
        initiatorOrigin: provider
      })
    ).toBe(false)
    expect(
      await allows(`${callback}?state=${state}&code=${code}`, 'mainFrame', {
        initiatorOrigin: provider
      })
    ).toBe(true)

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      redirect_uri: callback,
      client_id: 'supplier-browser',
      code,
      code_verifier: 'aBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    })
    const exchange = {
      method: 'POST',
      uploadData: [{ bytes: Buffer.from(body.toString()) }]
    }
    expect(await allows(metadataDocument.token_endpoint, 'xhr', exchange)).toBe(false)
    // The successful verifier and challenge use RFC 7636 Appendix B.
    body.set('code_verifier', 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    const verifiedExchange = {
      method: 'POST',
      id: 2,
      uploadData: [{ bytes: Buffer.from(body.toString()) }]
    }
    expect(await allows(metadataDocument.token_endpoint, 'xhr', verifiedExchange)).toBe(true)
    expect(await allows(metadataDocument.token_endpoint, 'xhr', verifiedExchange)).toBe(false)
    expect(await allows(metadataDocument.userinfo_endpoint, 'xhr')).toBe(true)
    expect(await allows(`${provider}/private/other`, 'xhr')).toBe(false)
  })
})
