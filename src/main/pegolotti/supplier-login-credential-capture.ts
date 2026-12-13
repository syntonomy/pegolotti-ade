import type { SupplierLoginFormFields } from './supplier-login-form-probe'

export type CapturedSupplierSignIn = { identifier: string; password: string }

export type SupplierLoginCredentialCapture = ReturnType<typeof createSupplierLoginCredentialCapture>

type SignInRequest = Pick<
  Electron.OnBeforeRequestListenerDetails,
  'method' | 'resourceType' | 'url' | 'uploadData'
>

const CAPTURE_TTL_MS = 10 * 60_000
// Long enough for the verification the closed window triggers, too short for a later unrelated sign-in.
const RETURN_GRACE_MS = 2 * 60_000
const MAX_BODY_BYTES = 16 * 1024

function singleValue(form: URLSearchParams, name: string, max: number): string | null {
  const values = form.getAll(name)
  const value = values.length === 1 ? values[0] : ''
  // A body posted in a legacy charset decodes to replacement characters, which would store a wrong password.
  return value.length >= 1 && value.length <= max && !value.includes('�') ? value : null
}

function readSignIn(
  form: SupplierLoginFormFields | null,
  request: SignInRequest,
  official: (value: string) => URL | null
): CapturedSupplierSignIn | null {
  if (
    !form ||
    request.method !== 'POST' ||
    request.resourceType !== 'mainFrame' ||
    form.enctype !== 'application/x-www-form-urlencoded'
  ) {
    return null
  }
  const target = official(request.url)
  const action = official(form.actionUrl)
  if (
    !target ||
    !action ||
    !official(form.documentUrl) ||
    target.origin !== action.origin ||
    target.pathname !== action.pathname
  ) {
    return null
  }
  const upload = request.uploadData
  const part = upload?.length === 1 ? upload[0] : undefined
  if (!part?.bytes || part.file || part.blobUUID || part.bytes.length > MAX_BODY_BYTES) {
    return null
  }
  const body = new URLSearchParams(part.bytes.toString('utf8'))
  const identifier = singleValue(body, form.identifierName, 320)?.trim()
  const password = singleValue(body, form.passwordName, 1024)
  return identifier && password ? { identifier, password } : null
}

/**
 * Holds, at most 10 minutes, the last sign-in the owner posted to the probed form of an official origin.
 * It is dropped once the portal shows its login form again, and shortly after the owner's window closes.
 */
export function createSupplierLoginCredentialCapture(options: {
  mayNavigate: (url: string) => boolean
  now?: () => number
}) {
  const now = options.now ?? Date.now
  let form: SupplierLoginFormFields | null = null
  let captured: (CapturedSupplierSignIn & { expiresAt: number }) | null = null
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const official = (value: string): URL | null => {
    const url = URL.parse(value)
    return url?.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      options.mayNavigate(url.href)
      ? url
      : null
  }
  const forget = (): void => {
    clearTimeout(timer)
    timer = undefined
    captured = null
  }
  // The password never outlives its deadline in memory, even when nothing reads it.
  const expireAt = (expiresAt: number): void => {
    if (!captured) {
      return
    }
    captured.expiresAt = Math.min(captured.expiresAt, expiresAt)
    clearTimeout(timer)
    timer = setTimeout(forget, Math.max(0, captured.expiresAt - now()))
    timer.unref?.()
  }
  return {
    /** Read before probing a document, so only a form loaded after the sign-in can reject it. */
    revision: (): number => revision,
    setForm(next: SupplierLoginFormFields | null, probedAt?: number): void {
      form = next
      // The login form shown again after a post means the portal did not accept that sign-in.
      if (next && probedAt === revision && captured) {
        forget()
      }
    },
    inspect(request: SignInRequest): void {
      try {
        const signIn = readSignIn(form, request, official)
        if (signIn) {
          revision += 1
          captured = { ...signIn, expiresAt: Number.POSITIVE_INFINITY }
          expireAt(now() + CAPTURE_TTL_MS)
        }
      } catch {
        // Never surfaces request contents.
      }
    },
    ownerWindowClosed(): void {
      form = null
      expireAt(now() + RETURN_GRACE_MS)
    },
    take(): CapturedSupplierSignIn | null {
      const value = captured
      forget()
      return value && now() < value.expiresAt
        ? { identifier: value.identifier, password: value.password }
        : null
    },
    clear(): void {
      form = null
      forget()
    }
  }
}
