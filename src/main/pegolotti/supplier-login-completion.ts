import type { BrowserWindow } from 'electron'
import { z } from 'zod'
import { watchConnectorPortalLogin } from './connector-portal-login-watch'
import { createSupplierPortalDocumentReadiness } from './supplier-portal-document-readiness'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import {
  supplierPortalLoginObservation,
  type SupplierPortalLoginObservation
} from './supplier-portal-login-observation'
import { sameSupplierOrigin } from './supplier-portal-origin'

const loginFlags = z.strictObject({ challenge: z.boolean(), signOut: z.boolean() })

/** A supplier page without a password field, after a sign-in form or with a sign-out link, ends the login. */
export function isSupplierLoginComplete(
  observation: SupplierPortalLoginObservation,
  sawChallenge: boolean,
  origin: string
): boolean {
  return (
    !observation.challenge &&
    (observation.signOut || sawChallenge) &&
    sameSupplierOrigin(observation.url, origin) !== null
  )
}

/** Closes the daily login window once the owner has signed in through its form, so the check starts alone. */
export function closeSupplierLoginWhenSignedIn(window: BrowserWindow, origin: string): void {
  const contents = window.webContents
  const captureDocument = createSupplierPortalDocumentReadiness(window)
  let sawChallenge = false
  let closing = false
  const observe = async (): Promise<void> => {
    const isDocumentCurrent = captureDocument()
    if (!isDocumentCurrent) {
      return
    }
    const url = contents.getURL()
    try {
      const flags = loginFlags.parse(
        await readSupplierPortalIsolatedScript(contents, supplierPortalLoginObservation)
      )
      if (closing || window.isDestroyed() || !isDocumentCurrent()) {
        return
      }
      sawChallenge ||= flags.challenge
      // A window that opens already signed in stays open for steps the portal asks after sign-in.
      if (sawChallenge && isSupplierLoginComplete({ url, ...flags }, sawChallenge, origin)) {
        closing = true
        window.close()
      }
    } catch {
      // A navigation can replace the document while the sign-in form is submitted.
    }
  }
  watchConnectorPortalLogin(window, observe, () => closing)
}
