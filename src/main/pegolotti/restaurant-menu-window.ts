import { BrowserWindow, session } from 'electron'
import { createHash } from 'node:crypto'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { captureRestaurantMenu } from './restaurant-menu-browser-capture'
import { menuRecord } from './restaurant-menu-fields'
import {
  isRestrictedRestaurantMenuHttpStatus,
  restaurantMenuSource,
  RestaurantMenuReadError,
  type RestaurantMenuSource
} from './restaurant-menu-source'

const windowLifetimeMs = 15 * 60_000

export type MenuWindow = {
  window: BrowserWindow
  source: RestaurantMenuSource
  profileId: string
  status: number
}

export function sameRestaurant(entry: RestaurantMenuSource, destination: string): boolean {
  try {
    const candidate = restaurantMenuSource(destination)
    const current = new URL(entry.url)
    const target = new URL(candidate.url)
    return (
      target.hostname.replace(/^www\./u, '') === current.hostname.replace(/^www\./u, '') &&
      target.pathname === current.pathname
    )
  } catch {
    return false
  }
}

export function createMenuWindow(
  profileId: string,
  source: RestaurantMenuSource,
  visible: boolean
): MenuWindow {
  const profileKey = createHash('sha256')
    .update(JSON.stringify([profileId, source.url]))
    .digest('hex')
  const browserSession = session.fromPartition(
    `persist:pegolotti-restaurant-menu-${source.platform}-${profileKey}`,
    { cache: false }
  )
  browserSession.setPermissionCheckHandler(() => false)
  browserSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  const window = new BrowserWindow({
    title: new URL(source.url).hostname,
    width: 1100,
    height: 800,
    autoHideMenuBar: true,
    show: visible && !isBackgroundLaunch(),
    webPreferences: {
      session: browserSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false
    }
  })
  const opened = { window, source, profileId, status: 0 }
  const rejectDownload = (event: Electron.Event) => event.preventDefault()
  browserSession.on('will-download', rejectDownload)
  const timeout = setTimeout(() => window.isDestroyed() || window.destroy(), windowLifetimeMs)
  window.once('closed', () => {
    clearTimeout(timeout)
    browserSession.off('will-download', rejectDownload)
  })
  window.on('page-title-updated', (event) => event.preventDefault())
  const restrict = (event: Electron.Event<{ url: string }>) => {
    if (!sameRestaurant(source, event.url)) {
      event.preventDefault()
    }
  }
  window.webContents.on('will-navigate', restrict)
  window.webContents.on('will-redirect', restrict)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('did-navigate', (_event, _url, status) => {
    opened.status = status
  })
  return opened
}

async function before<T>(promise: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(new RestaurantMenuReadError('unreachable', 'La plateforme tarde à répondre.')),
          Math.max(0, deadline - Date.now())
        )
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function navigate(opened: MenuWindow, url: string, deadline: number): Promise<void> {
  opened.status = 0
  try {
    await before(opened.window.loadURL(url), deadline)
  } catch {
    if (!opened.window.isDestroyed()) {
      const contents = opened.window.webContents
      if (
        sameRestaurant(opened.source, contents.getURL()) &&
        isRestrictedRestaurantMenuHttpStatus(opened.status)
      ) {
        return
      }
      contents.stop()
    }
    throw new RestaurantMenuReadError(
      'unreachable',
      'Le navigateur Pegolotti n’a pas pu ouvrir cette page.'
    )
  }
}

export async function evaluateMenuPage<T>(
  opened: MenuWindow,
  code: string,
  deadline: number
): Promise<T> {
  const contents = opened.window.isDestroyed() ? undefined : opened.window.webContents
  const current = () =>
    contents && !contents.isDestroyed() && sameRestaurant(opened.source, contents.getURL())
  if (!contents || !current()) {
    throw new RestaurantMenuReadError('unreadable', 'La carte source n’est pas chargée.')
  }
  const value: unknown = await before(
    contents.executeJavaScriptInIsolatedWorld(604, [{ code }]),
    deadline
  )
  if (!current()) {
    throw new RestaurantMenuReadError('unreadable', 'La page a changé pendant la lecture.')
  }
  return value as T
}

export async function capture(
  opened: MenuWindow,
  deadline: number,
  dishName?: string
): Promise<Record<string, unknown>> {
  const result = menuRecord(
    await evaluateMenuPage(
      opened,
      `${captureRestaurantMenu}(${JSON.stringify(dishName ?? '')})`,
      deadline
    )
  )
  if (isRestrictedRestaurantMenuHttpStatus(opened.status) || result.accessCheck === true) {
    throw new RestaurantMenuReadError(
      'access-restricted',
      'La plateforme affiche un contrôle d’accès.'
    )
  }
  return result
}

export function deliveryContextRequired(): RestaurantMenuReadError {
  return new RestaurantMenuReadError(
    'delivery-context-required',
    'La plateforme demande une adresse de livraison pour afficher la carte ou les choix des plats.'
  )
}
