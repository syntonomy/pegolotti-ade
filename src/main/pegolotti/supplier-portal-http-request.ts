import { net, type Session } from 'electron'
import { SupplierPortalTransportError } from './supplier-failure-log'
import { SupplierLoginRequired } from './supplier-adapter'
import { portalResponse } from './supplier-portal-response'
import { isConnectorSignInPath } from './connector-portal-route-policy'
export { sameSupplierOrigin } from './supplier-portal-origin'

const requestTimeoutMs = 30_000
const maxRedirects = 5
const maxResponseBytes = 32 * 1024 * 1024
const defaultAccept = 'text/html, application/pdf, application/octet-stream'

export type SupplierPortalPost = {
  body: string
  contentType: string
  accept: string
  followGetRedirects: boolean
  ajax?: true
}

export function supplierPortalForm(
  form: URLSearchParams,
  followGetRedirects: boolean
): SupplierPortalPost {
  return {
    body: form.toString(),
    contentType: 'application/x-www-form-urlencoded',
    accept: 'application/json',
    followGetRedirects,
    ajax: true
  }
}

export function supplierPortalJson(body: unknown): SupplierPortalPost {
  const payload = JSON.stringify(body)
  if (payload === undefined) {
    throw new Error('Le contenu de la demande est invalide.')
  }
  return {
    body: payload,
    contentType: 'application/json',
    accept: 'application/json',
    followGetRedirects: false
  }
}

type SupplierPortalHttpConnection = {
  session: Session
  name: string
  readUrl: (value: string) => URL | null
  followReadRedirect?: (value: string) => URL | null
  loginRedirectUrl?: string
  lifetime: AbortSignal
  readDeadline?: number
}

type PortalRedirectDenial = 'origin' | 'route' | 'parameters' | 'method' | 'limit'

export class SupplierPortalRedirectError extends Error {
  constructor(
    name: string,
    readonly reason: PortalRedirectDenial,
    // A redirect to a sign-in page of the requested origin: its session expired there.
    readonly signIn = false,
    readonly target?: { host: string; path: string }
  ) {
    super(`Redirection ${name} non autorisée.`)
  }
}

/** A read bounced to an identity provider or to its own origin's sign-in page. */
export function isSupplierPortalSessionBounce(error: unknown): boolean {
  return error instanceof SupplierPortalRedirectError && (error.reason === 'origin' || error.signIn)
}

function signInRedirect(value: string, initial: URL): boolean {
  const target = URL.parse(value)
  return Boolean(
    target && target.origin === initial.origin && isConnectorSignInPath(target.pathname)
  )
}

function redirectTarget(value: string) {
  const target = URL.parse(value)
  return target ? { host: target.host, path: target.pathname } : undefined
}

function destinationDenial(value: string, initial: URL): PortalRedirectDenial {
  const target = URL.parse(value)
  if (!target || target.origin !== initial.origin || target.username || target.password) {
    return 'origin'
  }
  return target.search || target.hash ? 'parameters' : 'route'
}

function isLoginRedirect(value: string, loginUrl: string | undefined, initial: URL): boolean {
  const target = URL.parse(value)
  const login = loginUrl && URL.parse(loginUrl)
  return Boolean(
    target &&
    login &&
    target.origin === initial.origin &&
    target.origin === login.origin &&
    target.pathname === login.pathname &&
    !target.username &&
    !target.password &&
    !target.hash
  )
}

export async function requestSupplierPortal(
  {
    session,
    name,
    readUrl,
    followReadRedirect,
    loginRedirectUrl,
    lifetime,
    readDeadline
  }: SupplierPortalHttpConnection,
  initial: URL | null,
  post?: SupplierPortalPost,
  accept = defaultAccept
): Promise<Response> {
  if (!initial) {
    throw new Error(`Adresse ${name} non autorisée.`)
  }
  const remaining = readDeadline === undefined ? requestTimeoutMs : readDeadline - Date.now()
  lifetime.throwIfAborted()
  if (remaining <= 0) {
    throw new SupplierPortalTransportError(`Le portail ${name} ne répond pas.`, {
      reason: 'timeout'
    })
  }
  const timeout = AbortSignal.timeout(Math.max(1, Math.min(requestTimeoutMs, remaining)))
  const signal = AbortSignal.any([lifetime, timeout])
  signal.throwIfAborted()

  return new Promise<Response>((resolve, reject) => {
    // Session.fetch cannot inspect Electron’s manual redirects before following them.
    const request = net.request({
      url: initial.href,
      session: session,
      method: post ? 'POST' : 'GET',
      credentials: 'include',
      redirect: 'manual'
    })
    let target = initial
    let redirects = 0
    let settled = false
    const settle = (): boolean => {
      if (settled) {
        return false
      }
      settled = true
      signal.removeEventListener('abort', abort)
      return true
    }
    const fail = (error: Error): void => {
      if (settle()) {
        reject(error)
        request.abort()
      }
    }
    const transportFailure = (
      message: string,
      reason: 'timeout' | 'network' | 'interrupted',
      error?: Error
    ): void => {
      const code = error?.message.match(/\bnet::(ERR_[A-Z0-9_]{1,64})\b/)?.[1]
      fail(
        new SupplierPortalTransportError(message, {
          reason,
          ...(code && { networkCode: code }),
          ...(redirects > 0 && { retryable: false })
        })
      )
    }
    const abort = (): void => {
      if (timeout.aborted) {
        transportFailure(`Le portail ${name} ne répond pas.`, 'timeout')
      } else {
        fail(new Error(`La session ${name} est fermée.`))
      }
    }
    signal.addEventListener('abort', abort, { once: true })
    request.on('error', (error) =>
      transportFailure(`Impossible de lire le portail ${name}.`, 'network', error)
    )
    request.on('redirect', (_status, method, url) => {
      const redirect =
        readUrl(url) ?? (!post && method === 'GET' ? (followReadRedirect?.(url) ?? null) : null)
      if (!redirect) {
        fail(
          !post && method === 'GET' && isLoginRedirect(url, loginRedirectUrl, initial)
            ? new SupplierLoginRequired('La session fournisseur a expiré. Reconnecte le compte.')
            : new SupplierPortalRedirectError(
                name,
                destinationDenial(url, initial),
                signInRedirect(url, initial),
                redirectTarget(url)
              )
        )
        return
      }
      if (post && redirect.origin !== initial.origin) {
        fail(new SupplierPortalRedirectError(name, 'origin'))
        return
      }
      if (method !== 'GET' || (post && !post.followGetRedirects)) {
        fail(new SupplierPortalRedirectError(name, 'method'))
        return
      }
      if (++redirects > maxRedirects) {
        fail(new SupplierPortalRedirectError(name, 'limit'))
        return
      }
      target = redirect
      request.followRedirect()
    })
    request.on('response', (incoming) => {
      const chunks: Buffer[] = []
      let byteLength = 0
      incoming.on('error', (error) =>
        transportFailure(`La réponse du portail ${name} a été interrompue.`, 'interrupted', error)
      )
      incoming.on('data', (chunk: Buffer) => {
        if (settled) {
          return
        }
        if (byteLength + chunk.length > maxResponseBytes) {
          fail(new Error(`Le document ${name} dépasse la taille prise en charge.`))
          return
        }
        byteLength += chunk.length
        chunks.push(chunk)
      })
      incoming.on('end', () => {
        if (!settled) {
          try {
            const response = portalResponse(incoming, target, chunks, byteLength, redirects > 0)
            settle()
            resolve(response)
          } catch {
            fail(new Error(`Réponse ${name} non prise en charge.`))
          }
        }
      })
    })
    request.setHeader('Accept', post?.accept ?? accept)
    if (post) {
      request.setHeader('Content-Type', post.contentType)
      if (post.ajax) {
        request.setHeader('X-Requested-With', 'XMLHttpRequest')
      }
    }
    request.end(post?.body)
  })
}
