import { webContents, type Session, type WebContents } from 'electron'
import { isHiddenHelperContents, openHiddenHelperWindow } from '../hidden-helper-window'
import { acquireElectronDebugger } from '../cdp/debugger/electron-debugger-lease'

export type CookieClearDebugger = {
  sendCommand: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}

type CookieClearSession = {
  debugger: CookieClearDebugger
  dispose: () => void
}

const COOKIE_COMMAND_DEADLINE_MS = 10_000
const COOKIE_HELPER_URL = 'data:text/html,<!doctype html><title>cookie-clear</title>'
const cookieHelpers = new WeakSet<WebContents>()

export function isCookieDebuggerHelperRequest(
  target: Session,
  request: Pick<
    Electron.OnBeforeRequestListenerDetails,
    'webContentsId' | 'url' | 'method' | 'resourceType'
  >
): boolean {
  if (
    request.method !== 'GET' ||
    request.resourceType !== 'mainFrame' ||
    request.url !== COOKIE_HELPER_URL ||
    request.webContentsId === undefined
  ) {
    return false
  }
  const contents = webContents.fromId(request.webContentsId)
  return Boolean(
    contents &&
    !contents.isDestroyed() &&
    contents.session === target &&
    cookieHelpers.has(contents) &&
    isHiddenHelperContents(contents)
  )
}

async function attachCookieClearSession(
  targetSession: Session,
  signal: AbortSignal
): Promise<CookieClearSession> {
  // A dedicated target can be retired without closing a user's tab or another debugger lease.
  const window = openHiddenHelperWindow(targetSession)
  const contents = window.webContents
  cookieHelpers.add(contents)
  let retired = false
  const retire = () => {
    if (!retired) {
      retired = true
      cookieHelpers.delete(contents)
      window.destroy()
    }
  }
  signal.addEventListener('abort', retire, { once: true })
  try {
    await window.loadURL(COOKIE_HELPER_URL)
    signal.throwIfAborted()
    if (contents.isDestroyed()) {
      throw new Error('Could not attach to the cookie session')
    }
    const lease = acquireElectronDebugger(contents)
    return {
      debugger: contents.debugger,
      dispose: () => {
        signal.removeEventListener('abort', retire)
        try {
          lease.release()
        } finally {
          retire()
        }
      }
    }
  } catch (error) {
    signal.removeEventListener('abort', retire)
    retire()
    throw error
  }
}

export function openCookieDebuggerSession(targetSession: Session) {
  let attached: CookieClearSession | null = null
  let pendingAttach: Promise<CookieClearSession> | null = null
  let disposed = false
  const retirement = new AbortController()
  const dispose = () => {
    disposed = true
    try {
      attached?.dispose()
    } finally {
      attached = null
      retirement.abort()
    }
  }
  const bounded = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (disposed) {
      throw new Error('Cookie clear store was disposed')
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            // Destroy/detach synchronously before allowing the mutation lock to be released.
            dispose()
            reject(new Error('Cookie session command timed out'))
          }, COOKIE_COMMAND_DEADLINE_MS)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  const attach = async () => {
    if (disposed) {
      throw new Error('Cookie clear store was disposed')
    }
    if (attached) {
      return attached
    }
    if (pendingAttach) {
      return pendingAttach
    }
    const pending = bounded(() => attachCookieClearSession(targetSession, retirement.signal)).then(
      (session) => {
        if (disposed) {
          session.dispose()
          throw new Error('Cookie clear store was disposed during debugger attachment')
        }
        attached = {
          dispose: session.dispose,
          debugger: {
            sendCommand: (method, params) =>
              bounded(() => session.debugger.sendCommand(method, params))
          }
        }
        return attached
      }
    )
    pendingAttach = pending
    try {
      return await pending
    } finally {
      if (pendingAttach === pending) {
        pendingAttach = null
      }
    }
  }
  return { attach, dispose }
}
