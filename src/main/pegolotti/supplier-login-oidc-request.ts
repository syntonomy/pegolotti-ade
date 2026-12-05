import { createHash } from 'node:crypto'
import { getDomain } from 'tldts'
import type { SupplierLoginOidcMetadata } from './supplier-login-oidc-metadata'

const codeParameters = ['grant_type', 'code', 'client_id', 'redirect_uri', 'code_verifier']
const pkceValue = /^[A-Za-z0-9._~-]{43,128}$/
const reservedReturnParameters = new Set([
  'code',
  'state',
  'error',
  'errordescription',
  'erroruri',
  'accesstoken',
  'idtoken',
  'refreshtoken',
  'tokentype',
  'expiresin',
  'sessionstate',
  'iss',
  'scope',
  'clientsecret',
  'clientassertion',
  'assertion',
  'codeverifier',
  'codechallenge',
  'codechallengemethod',
  'password',
  'passwd',
  'authorization',
  'token',
  'apikey',
  'secret'
])

export type SupplierLoginOidcFlow = {
  metadata: SupplierLoginOidcMetadata
  redirect: URL
  expiresAt: number
  requestId: number
} & (
  | (NonNullable<ReturnType<typeof parseSupplierLoginCodeAuthorization>> & {
      code?: string
      token?: number
    })
  | { kind: 'fragment'; returned?: true }
)

export function soleParameter(values: URLSearchParams, name: string, maximum: number) {
  const entries = values.getAll(name)
  const [value] = entries
  return entries.length === 1 && value && value.length <= maximum ? value : undefined
}

export function supplierLoginAuthAddress(value: string): URL | null {
  const target = URL.parse(value)
  return target?.protocol === 'https:' && !target.username && !target.password && !target.port
    ? target
    : null
}

export function matchSupplierLoginEndpoint(target: URL, endpoint: URL) {
  return target.origin === endpoint.origin && target.pathname === endpoint.pathname
}

function portalRedirect(params: URLSearchParams, portalOrigin: string): URL | null {
  const raw = soleParameter(params, 'redirect_uri', 1024)
  const redirect = raw && supplierLoginAuthAddress(raw)
  return redirect &&
    redirect.origin === portalOrigin &&
    !redirect.href.includes('#') &&
    redirect.href.length <= 1024 &&
    redirect.searchParams.size <= 8 &&
    [...redirect.searchParams].every(
      ([key, value]) =>
        /^[A-Za-z][A-Za-z0-9._~-]{0,63}$/.test(key) &&
        value.length <= 256 &&
        redirect.searchParams.getAll(key).length === 1 &&
        !reservedReturnParameters.has(key.toLowerCase().replace(/[._~-]/g, ''))
    )
    ? redirect
    : null
}

export function parseSupplierLoginCodeAuthorization(
  target: URL,
  metadata: SupplierLoginOidcMetadata,
  portalOrigin: string,
  mainFrame: boolean
) {
  if (!matchSupplierLoginEndpoint(target, metadata.authorization) || target.hash) {
    return null
  }
  return parseSupplierLoginCodeRequest(target, portalOrigin, mainFrame)
}

export function parseSupplierLoginCodeRequest(
  target: URL,
  portalOrigin: string,
  mainFrame: boolean
) {
  if (target.hash || !supplierLoginAuthAddress(target.href)) {
    return null
  }
  const { searchParams: params } = target
  const state = soleParameter(params, 'state', 512)
  const clientId = soleParameter(params, 'client_id', 512)
  const challenge = soleParameter(params, 'code_challenge', 43)
  const redirect = portalRedirect(params, portalOrigin)
  if (
    !state ||
    !clientId ||
    !challenge ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
    !redirect ||
    soleParameter(params, 'response_type', 8) !== 'code' ||
    !soleParameter(params, 'scope', 512)?.split(' ').includes('openid') ||
    soleParameter(params, 'code_challenge_method', 8) !== 'S256' ||
    (!mainFrame && soleParameter(params, 'prompt', 8) !== 'none') ||
    (params.has('response_mode') && soleParameter(params, 'response_mode', 8) !== 'query') ||
    params.has('request') ||
    params.has('request_uri')
  ) {
    return null
  }
  return { kind: 'code' as const, state, redirect, clientId, challenge }
}

export function parseSupplierLoginFragmentAuthorization(target: URL, portalOrigin: string) {
  const options = { allowPrivateDomains: true }
  const mainSite = getDomain(portalOrigin, options)
  const { searchParams: params } = target
  const redirect = portalRedirect(params, portalOrigin)
  const responseType = soleParameter(params, 'response_type', 32)?.split(' ').sort().join(' ')
  const nonce = soleParameter(params, 'nonce', 256)
  if (
    !mainSite ||
    target.origin === portalOrigin ||
    getDomain(target.hostname, options) !== mainSite ||
    target.href.length > 8192 ||
    target.hash ||
    !redirect ||
    redirect.search ||
    (responseType !== 'id_token' && responseType !== 'id_token token') ||
    !nonce ||
    !/^[A-Za-z0-9._~+/=-]{6,256}$/.test(nonce) ||
    !soleParameter(params, 'client_id', 512) ||
    !soleParameter(params, 'scope', 512)?.split(' ').includes('openid') ||
    (params.has('response_mode') && soleParameter(params, 'response_mode', 8) !== 'fragment') ||
    (params.has('state') && !soleParameter(params, 'state', 512)) ||
    params.has('request') ||
    params.has('request_uri') ||
    params.has('code_challenge') ||
    params.has('code_challenge_method') ||
    params.has('code_verifier')
  ) {
    return null
  }
  return { redirect, responseType }
}

export function matchesSupplierLoginTokenExchange(
  flow: NonNullable<ReturnType<typeof parseSupplierLoginCodeAuthorization>> & { code?: string },
  request: Electron.OnBeforeRequestListenerDetails
): boolean {
  const bytes = request.uploadData?.length === 1 ? request.uploadData[0]?.bytes : undefined
  if (!flow.code || !bytes || bytes.length > 8192) {
    return false
  }
  const params = new URLSearchParams(bytes.toString('utf8'))
  const verifier = soleParameter(params, 'code_verifier', 128)
  return Boolean(
    params.size === codeParameters.length &&
    codeParameters.every((parameter) => params.getAll(parameter).length === 1) &&
    params.get('grant_type') === 'authorization_code' &&
    params.get('client_id') === flow.clientId &&
    params.get('redirect_uri') === flow.redirect.href &&
    params.get('code') === flow.code &&
    verifier &&
    pkceValue.test(verifier) &&
    createHash('sha256').update(verifier, 'ascii').digest('base64url') === flow.challenge
  )
}

export function isSupplierLoginAuthorizationPending(flow: SupplierLoginOidcFlow) {
  return flow.kind === 'code' ? !flow.code : !flow.returned
}

export function receiveSupplierLoginCallback(
  target: URL,
  method: string,
  flow: SupplierLoginOidcFlow
): boolean | undefined {
  if (flow.kind === 'fragment') {
    if (method !== 'GET' || flow.returned || target.href.split('#', 1)[0] !== flow.redirect.href) {
      return false
    }
    // The portal owns its fragment, nonce and response validation.
    flow.returned = true
    return true
  }
  if (!matchSupplierLoginEndpoint(target, flow.redirect)) {
    return undefined
  }
  const state = soleParameter(target.searchParams, 'state', 512)
  if (
    method !== 'GET' ||
    state !== flow.state ||
    target.hash ||
    flow.code ||
    [...flow.redirect.searchParams].some(
      ([key, value]) =>
        target.searchParams.getAll(key).length !== 1 || target.searchParams.get(key) !== value
    )
  ) {
    return false
  }
  const code = soleParameter(target.searchParams, 'code', 4096)
  if (code) {
    flow.code = code
    return true
  }
  return Boolean(soleParameter(target.searchParams, 'error', 256))
}
