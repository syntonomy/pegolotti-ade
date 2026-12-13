import type { BrowserWindow } from 'electron'
import type { SupplierPortalLogin } from './supplier-portal-browser-policy'
import type { SupplierLoginCredentialCapture } from './supplier-login-credential-capture'
import {
  readSupplierLoginFormFields,
  supplierLoginFormFieldsProbe
} from './supplier-login-form-probe'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'

const owners = new WeakMap<SupplierLoginCredentialCapture, BrowserWindow>()

// Re-read on loads and keystrokes, so a form rendered by script is known before the owner submits it.
function watchLoginFormFields(
  window: BrowserWindow,
  capture: SupplierLoginCredentialCapture
): void {
  const contents = window.webContents
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let again = false
  async function probe(): Promise<void> {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        if (window.isDestroyed() || contents.isDestroyed() || contents.isLoading()) {
          return
        }
        const location = contents.getURL()
        const probedAt = capture.revision()
        const fields = readSupplierLoginFormFields(
          await readSupplierPortalIsolatedScript(contents, supplierLoginFormFieldsProbe)
        )
        if (!contents.isDestroyed() && contents.getURL() === location) {
          capture.setForm(fields?.documentUrl === location ? fields : null, probedAt)
        }
      } while (again)
    } catch {
      // A navigation can replace the probed document; the next load probes again.
    } finally {
      running = false
    }
  }
  const schedule = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void probe(), 120)
  }
  const onInput = (_event: Electron.Event, input: Electron.Input): void => {
    if (input.type === 'keyDown') {
      schedule()
    }
  }
  contents.on('did-finish-load', schedule)
  contents.on('did-navigate-in-page', schedule)
  contents.on('before-input-event', onInput)
  window.once('closed', () => {
    clearTimeout(timer)
    if (owners.get(capture) === window) {
      owners.delete(capture)
      capture.ownerWindowClosed()
    }
    if (!contents.isDestroyed()) {
      contents.off('did-finish-load', schedule)
      contents.off('did-navigate-in-page', schedule)
      contents.off('before-input-event', onInput)
    }
  })
}

/** Only the window the owner signs in to captures; hidden and read-only windows never get a capture. */
export function captureSupplierOwnerSignIn(
  login: SupplierPortalLogin | undefined,
  capture: SupplierLoginCredentialCapture
): SupplierPortalLogin | undefined {
  if (login?.ownerSolvesChallenges && !login.credentialCapture) {
    capture.clear()
    login.credentialCapture = capture
    owners.set(capture, login.window)
    watchLoginFormFields(login.window, capture)
  }
  return login
}
