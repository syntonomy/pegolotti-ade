export type SupplierPortalPolicy = {
  partition: string
  name: string
  origin: string
  loginUrl: string
  loginRedirectUrl?: string
  readUrl: (value: string) => URL | null
  retryReadUrl?: (url: URL) => boolean
  navigationOrigins?: readonly string[]
  // Same-site shops read like the primary origin; identity hosts never belong here.
  linkedOrigins?: readonly string[]
  resourceOrigins?: readonly string[]
  formReadPaths?: ReadonlySet<string>
  // Origin of cart writes when the cart lives on a linked shop; the primary origin otherwise.
  cartOrigin?: string
  cartUrl?: (value: string) => URL | null
  cartFollowGetRedirects?: boolean
  jsonPostPaths?: readonly string[]
}

import type { BrowserWindow, Session } from 'electron'
import { isCookieDebuggerHelperRequest } from '../browser/cookies/browser-cookie-debugger-session'
import { sameSupplierOrigin } from './supplier-portal-http-request'
import type { SupplierLoginIdentity } from './supplier-login-identity'
import type { SupplierLoginCredentialCapture } from './supplier-login-credential-capture'
import {
  supplierHandoffRequest,
  supplierReadOnlyRequest
} from './supplier-portal-readonly-registry'
import {
  allowsSupplierLoginDisplayResource,
  allowsSupplierLoginStaticResource,
  supplierIdentityScriptPolicy,
  supplierLoginScriptPolicy,
  supplierLoginStaticOrigins
} from './supplier-login-static-resources'
import { allowsSupplierLoginChallengeRequest } from './supplier-login-challenge-providers'
import {
  restrictSupplierPreviewDocument,
  type SupplierPreviewRequestPolicy
} from './supplier-portal-preview-requests'

const configuredSessions = new WeakSet<Session>()
export function supplierPortalBrowserConfigured(session: Session): boolean {
  return configuredSessions.has(session)
}

export type SupplierPortalLogin = {
  window: BrowserWindow
  onReturn: () => void
  identity: SupplierLoginIdentity
  /** Only the window the owner sees may load anti-bot challenges; hidden sign-in must stop at them. */
  ownerSolvesChallenges?: boolean
  staticOrigins?: ReadonlySet<string>
  scripts?: ReturnType<typeof supplierLoginScriptPolicy>
  credentialCapture?: SupplierLoginCredentialCapture
}

type BrowserPolicyState = {
  login: () => SupplierPortalLogin | undefined
  checkoutRequests: ReadonlyMap<number, ReadonlySet<string>>
  readOnlyRequests: ReadonlyMap<number, SupplierPreviewRequestPolicy>
  mayNavigate: (url: string) => boolean
  allowsLoginChallenges: () => boolean
  rejectDownload: (event: Electron.Event) => void
}

export function configureSupplierPortalBrowser(
  browserSession: Session,
  policy: SupplierPortalPolicy,
  options: BrowserPolicyState,
  temporary = false
): void {
  browserSession.setPermissionCheckHandler(() => false)
  browserSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  browserSession.webRequest.onBeforeRequest((details, answer) => {
    if (isCookieDebuggerHelperRequest(browserSession, details)) {
      answer({ cancel: false })
      return
    }
    const login =
      !temporary &&
      details.webContentsId !== undefined &&
      options.login()?.window.webContents.id === details.webContentsId
        ? options.login()
        : undefined
    login?.credentialCapture?.inspect(details)
    if (login && details.resourceType === 'mainFrame') {
      login.staticOrigins = undefined
      login.scripts = undefined
    }
    const handoff =
      details.webContentsId !== undefined &&
      supplierHandoffRequest(browserSession, details.webContentsId)
    if (handoff) {
      answer({ cancel: !handoff(details) })
      return
    }
    const checkout = options.checkoutRequests.get(details.webContentsId ?? -1)
    if (
      checkout &&
      (!/^(GET|HEAD|OPTIONS)$/.test(details.method) ||
        (details.resourceType === 'mainFrame' && !checkout.has(details.url)))
    ) {
      answer({ cancel: true })
      return
    }
    const readOnly =
      details.webContentsId &&
      (supplierReadOnlyRequest(browserSession, details.webContentsId) ??
        options.readOnlyRequests.get(details.webContentsId))
    if (readOnly) {
      answer({ cancel: !readOnly.allows(details) })
      return
    }
    if (
      login?.ownerSolvesChallenges &&
      options.allowsLoginChallenges() &&
      allowsSupplierLoginChallengeRequest(details)
    ) {
      answer({ cancel: false })
      return
    }
    const identityDecision = login?.identity.decideRequest(details)
    if (identityDecision !== undefined) {
      if (typeof identityDecision === 'boolean') {
        answer({ cancel: !identityDecision })
      } else {
        void identityDecision.then(
          (allowed) => answer({ cancel: options.login() !== login || !allowed }),
          () => answer({ cancel: true })
        )
      }
      return
    }
    const allowed =
      !temporary &&
      (details.resourceType === 'mainFrame'
        ? options.mayNavigate(details.url)
        : options.mayNavigate(details.url) ||
          (policy.resourceOrigins ?? []).some((origin) =>
            Boolean(sameSupplierOrigin(details.url, origin))
          ) ||
          login?.scripts?.(details) === true ||
          Boolean(login && allowsSupplierLoginDisplayResource(details)) ||
          Boolean(
            login?.staticOrigins && allowsSupplierLoginStaticResource(login.staticOrigins, details)
          ))
    answer({ cancel: !allowed })
  })
  restrictSupplierPreviewDocument(
    browserSession.webRequest,
    (id) => supplierReadOnlyRequest(browserSession, id) ?? options.readOnlyRequests.get(id),
    (details) => {
      const login = options.login()
      if (
        !temporary &&
        login &&
        details.webContentsId !== undefined &&
        login.window.webContents.id === details.webContentsId &&
        details.resourceType === 'mainFrame' &&
        details.statusCode >= 200 &&
        details.statusCode < 300 &&
        details.responseHeaders
      ) {
        if (sameSupplierOrigin(details.url, policy.origin)) {
          login.staticOrigins = supplierLoginStaticOrigins(details.responseHeaders)
          login.scripts = supplierLoginScriptPolicy(details.responseHeaders, policy.origin)
          login.identity.observePortal(details.responseHeaders)
        } else {
          const identity = login.identity.activeIdentityOrigin()
          const document = identity && sameSupplierOrigin(details.url, identity)
          if (document) {
            login.staticOrigins = supplierLoginStaticOrigins(details.responseHeaders)
            const scripts = supplierIdentityScriptPolicy(details.responseHeaders, document)
            login.scripts = (request) =>
              login.identity.activeIdentityOrigin() === identity && scripts(request)
          }
        }
      }
    }
  )
  // Worker-relayed requests carry no webContentsId, so they would escape the window-scoped guards.
  browserSession.webRequest.onBeforeSendHeaders((details, answer) =>
    answer({
      cancel: registersServiceWorker(details.requestHeaders),
      requestHeaders: details.requestHeaders
    })
  )
  browserSession.off('will-download', options.rejectDownload)
  browserSession.on('will-download', options.rejectDownload)
  if (!temporary && !configuredSessions.has(browserSession)) {
    void browserSession
      .clearStorageData({ storages: ['serviceworkers', 'cachestorage'] })
      .catch(() => {})
  }
  configuredSessions.add(browserSession)
}

function registersServiceWorker(headers: Record<string, string>): boolean {
  return Object.entries(headers).some(
    ([name, value]) => name.toLowerCase() === 'service-worker' && value.trim() === 'script'
  )
}
