import type { BrowserWindow } from 'electron'
import type { PegolottiSupplierCheckoutResult } from '../../shared/pegolotti-catalogue'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'

export type SupplierCheckoutTarget = { cartUrl: string; reviewUrl?: string }

export function requireSupplierCheckoutTarget(
  target: SupplierCheckoutTarget,
  mayNavigate: (url: string) => boolean
): URL {
  const cart = new URL(target.cartUrl)
  const review = target.reviewUrl && new URL(target.reviewUrl)
  if (
    !mayNavigate(cart.href) ||
    cart.hash ||
    (review && (review.origin !== cart.origin || review.hash || review.username || review.password))
  ) {
    throw new Error('Adresse de commande fournisseur non autorisée.')
  }
  return cart
}

export async function showSupplierCheckout(
  target: SupplierCheckoutTarget,
  window: BrowserWindow,
  assertCurrent: () => void,
  allowInteraction: () => void
): Promise<PegolottiSupplierCheckoutResult> {
  async function load(url: string): Promise<boolean> {
    let timeout: ReturnType<typeof setTimeout> | undefined
    let status = 0
    const contents = window.webContents
    const onNavigate = (_event: Electron.Event, _url: string, response: number) => {
      status = response
    }
    contents.on('did-navigate', onNavigate)
    try {
      await Promise.race([
        window.loadURL(url),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Le portail met trop de temps à répondre.')),
            18_000
          )
        })
      ])
      const landing = new URL(contents.getURL())
      const expected = new URL(url)
      return status >= 200 && status < 300 && landing.href === expected.href
    } catch {
      if (!window.isDestroyed()) {
        window.webContents.stop()
      }
      return false
    } finally {
      clearTimeout(timeout)
      if (!contents.isDestroyed()) {
        contents.off('did-navigate', onNavigate)
      }
    }
  }

  try {
    assertCurrent()
    const reviewOpened = Boolean(target.reviewUrl && (await load(target.reviewUrl)))
    assertCurrent()
    if (!reviewOpened && !(await load(target.cartUrl))) {
      throw new Error('Le panier n’a pas pu être ouvert sur le portail fournisseur.')
    }
    assertCurrent()
    if (!isBackgroundLaunch()) {
      allowInteraction()
      window.show()
    }
    return reviewOpened ? 'checkout' : 'cart'
  } catch (error) {
    if (!window.isDestroyed()) {
      window.destroy()
    }
    throw error
  }
}

export function openSupplierCheckoutWindow(
  target: SupplierCheckoutTarget,
  provider: {
    name: string
    mayNavigate: (value: string) => boolean
    createWindow: () => BrowserWindow
    pages: Set<BrowserWindow>
    pending: Map<number, ReadonlySet<string>>
    assertCurrent: () => void
  }
) {
  const cart = requireSupplierCheckoutTarget(target, provider.mayNavigate)
  const window = provider.createWindow()
  const id = window.webContents.id
  provider.pages.add(window)
  provider.pending.set(
    id,
    new Set([cart.href, ...(target.reviewUrl ? [new URL(target.reviewUrl).href] : [])])
  )
  window.once('closed', () => {
    provider.pending.delete(id)
    provider.pages.delete(window)
  })
  window.setTitle(`Commande ${provider.name} · ${cart.hostname}`)
  return showSupplierCheckout(target, window, provider.assertCurrent, () =>
    provider.pending.delete(id)
  )
}
