import type { BrowserWindow, WebContents } from 'electron'
import { isAbortedNavigationError } from '../browser/agent-browser/commands/agent-browser-navigation-settle'
import type { SupplierStoredCredential } from './supplier-credential-vault'
import { SupplierLoginIdentity } from './supplier-login-identity'
import {
  readSupplierLoginFormProbe,
  supplierLoginFormProbe,
  supplierLoginFormSubmission
} from './supplier-login-form-probe'
import type { SupplierPortalLogin } from './supplier-portal-browser-policy'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'

export type SupplierAutomaticLoginOutcome =
  | 'signed_in'
  | 'submitted'
  | 'no_credentials'
  | 'unsupported'
  | 'busy'
  | 'captcha'
  | 'second_factor'
  | 'unknown_form'
  | 'rejected'
  | 'failed'

const SIGN_IN_TIMEOUT_MS = 30_000
const SUBMIT_SETTLE_MS = 20_000
const LOAD_SETTLE_MS = 10_000

/** Resolves once the next or current load stops, or after `timeoutMs`. */
export function settleSupplierPortalLoad(
  contents: WebContents,
  signal: AbortSignal,
  timeoutMs: number
): Promise<void> {
  return new Promise((resolve) => {
    let started = contents.isLoading()
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      if (!contents.isDestroyed()) {
        contents.off('did-start-loading', onStart)
        contents.off('did-stop-loading', onStop)
      }
      resolve()
    }
    const onStart = () => {
      started = true
    }
    const onStop = () => {
      if (started) {
        finish()
      }
    }
    const timer = setTimeout(finish, timeoutMs)
    signal.addEventListener('abort', finish, { once: true })
    contents.on('did-start-loading', onStart)
    contents.on('did-stop-loading', onStop)
  })
}

async function probeForm(contents: WebContents) {
  return readSupplierLoginFormProbe(
    await readSupplierPortalIsolatedScript(contents, supplierLoginFormProbe)
  )
}

/** Fills one simple login form on an allowed https origin; every error becomes `failed`, without its message. */
export async function runSupplierAutomaticLogin(
  window: BrowserWindow,
  destination: string,
  credential: SupplierStoredCredential,
  mayFill: (url: string) => boolean,
  signal: AbortSignal
): Promise<SupplierAutomaticLoginOutcome> {
  const contents = window.webContents
  const allowed = (url: string) => URL.parse(url)?.protocol === 'https:' && mayFill(url)
  try {
    await window.loadURL(destination).catch((error: unknown) => {
      if (!isAbortedNavigationError(error)) {
        throw error
      }
    })
    if (contents.isLoading()) {
      await settleSupplierPortalLoad(contents, signal, LOAD_SETTLE_MS)
    }
    signal.throwIfAborted()
    if (!allowed(contents.getURL())) {
      return 'unknown_form'
    }
    const form = await probeForm(contents)
    if (form.state !== 'simple') {
      return form.state
    }
    if (!form.actionOrigin || !allowed(`${form.actionOrigin}/`)) {
      return 'unknown_form'
    }
    const submitting = settleSupplierPortalLoad(contents, signal, SUBMIT_SETTLE_MS)
    const submitted = await readSupplierPortalIsolatedScript(
      contents,
      supplierLoginFormSubmission(credential, form.actionOrigin)
    )
    if (submitted !== true) {
      return 'unknown_form'
    }
    await submitting
    signal.throwIfAborted()
    const after = await probeForm(contents)
    if (after.state === 'second_factor' || after.state === 'signed_in') {
      return after.state
    }
    if (!after.password) {
      return 'submitted'
    }
    await credential.refuse?.().catch(() => undefined)
    return 'rejected'
  } catch {
    return 'failed'
  }
}

export type SupplierAutomaticLoginPorts = {
  origin: string
  lifetime: AbortSignal
  credential?: () => Promise<SupplierStoredCredential | null>
  unavailable: () => 'unsupported' | 'busy' | null
  access: { restoreNativeSession: () => Promise<void>; signInCapture?: { clear: () => void } }
  loginDestination: { select: () => Promise<string> }
  slot: {
    current: () => SupplierPortalLogin | undefined
    assign: (login: SupplierPortalLogin | undefined) => void
  }
  createWindow: (identity: SupplierLoginIdentity) => BrowserWindow
  mayNavigate: (url: string) => boolean
}

/** Signs in once in a hidden window that is never shown and always destroyed. */
export async function signInSupplierPortalAutomatically(
  ports: SupplierAutomaticLoginPorts
): Promise<SupplierAutomaticLoginOutcome> {
  const blocked = ports.unavailable()
  if (blocked) {
    return blocked
  }
  if (!ports.credential) {
    return 'no_credentials'
  }
  const scope = new AbortController()
  const timeout = setTimeout(() => scope.abort(), SIGN_IN_TIMEOUT_MS)
  const signal = AbortSignal.any([ports.lifetime, scope.signal])
  let login: SupplierPortalLogin | undefined
  try {
    const credential = await ports.credential()
    if (!credential) {
      return 'no_credentials'
    }
    await ports.access.restoreNativeSession()
    const destination = await ports.loginDestination.select()
    signal.throwIfAborted()
    const unavailable = ports.unavailable()
    if (unavailable) {
      return unavailable
    }
    // A session proven by the saved sign-in must never store an earlier, unverified capture.
    ports.access.signInCapture?.clear()
    const identity = new SupplierLoginIdentity(ports.origin, signal)
    const window = ports.createWindow(identity)
    login = { window, onReturn: () => {}, identity, hidden: true }
    ports.slot.assign(login)
    const aborted = new Promise<'failed'>((resolve) => {
      signal.addEventListener('abort', () => resolve('failed'), { once: true })
    })
    return await Promise.race([
      runSupplierAutomaticLogin(window, destination, credential, ports.mayNavigate, signal),
      aborted
    ])
  } catch {
    return 'failed'
  } finally {
    clearTimeout(timeout)
    scope.abort()
    if (login) {
      if (ports.slot.current() === login) {
        ports.slot.assign(undefined)
      }
      if (!login.window.isDestroyed()) {
        login.window.destroy()
      }
    }
  }
}
