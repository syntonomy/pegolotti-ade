import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { SupplierLoginDestinationController } from './supplier-login-destination-controller'
import {
  activateSupplierRenderedLoginLink,
  supplierRenderedLoginDestination
} from './supplier-login-rendered-destination'

vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => '/fixture/profile'
}))
vi.mock('./supplier-portal-http-request', () => ({
  requestSupplierPortal: () => {
    throw new Error('Public HTTP not used')
  }
}))
vi.mock('./database-worker/supplier-login-destination-client', () => ({
  SupplierLoginDestinationStore: class {}
}))
vi.mock('./supplier-portal-rendered-document', () => ({
  readSupplierRenderedDocument: async () => ({
    url: 'https://orders.example.com/shop',
    challenge: false,
    links: [{ href: '/account/signin/', label: 'Me connecter' }]
  })
}))

it('opens the login anchor actually rendered by the commercial SPA before any credential entry', async () => {
  let url = 'https://orders.example.com/shop'
  const opened = Promise.withResolvers<string>()
  const anchor = {
    getClientRects: () => [{}],
    getAttribute: () => '/account/signin/',
    click: () => {
      url = 'https://identity.example.com/web/signin'
      opened.resolve(url)
    }
  }
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    getURL: () => url,
    executeJavaScriptInIsolatedWorld: async (
      _world: number,
      scripts: Electron.WebSource[],
      userGesture: boolean
    ) => {
      if (!userGesture) {
        throw new Error('Supplier link activation requires a user gesture')
      }
      return runInNewContext(scripts[0]?.code ?? '', {
        URL,
        location: {
          get href() {
            return url
          }
        },
        document: { querySelectorAll: () => [anchor] },
        getComputedStyle: () => ({ visibility: 'visible' })
      })
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: observe uses only this window's events, visibility, loadURL and the supplied WebContents surface.
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    isVisible: () => false,
    loadURL: async (target: string) => {
      url = target
    }
  }) as unknown as BrowserWindow
  const controller = new SupplierLoginDestinationController(
    'fixture',
    {
      origin: 'https://orders.example.com',
      loginUrl: url,
      partition: 'fixture',
      name: 'Fournisseur fictif',
      readUrl: () => null
    },
    new AbortController().signal
  )
  controller.observe(window)
  contents.emit('did-finish-load')
  expect(await opened.promise).toBe('https://identity.example.com/web/signin')
  expect(controller.status()).toBeUndefined()
  window.emit('closed')
})

it('activates the observed link when the page replaces its main-world URL constructor', async () => {
  let destination = 'https://orders.example.com/shop'
  const anchor = {
    getClientRects: () => [{}],
    getAttribute: () => '/account/signin/',
    click: () => {
      destination = 'https://identity.example.com/web/signin'
    }
  }
  const dom = {
    location: {
      get href() {
        return destination
      }
    },
    document: { querySelectorAll: () => [anchor] },
    getComputedStyle: () => ({ visibility: 'visible' })
  }
  const mainWorld = { ...dom, URL: { ownedByPage: true } }
  const isolatedWorld = { ...dom, URL }
  const contents = {
    executeJavaScript: async (code: string) => runInNewContext(code, mainWorld),
    executeJavaScriptInIsolatedWorld: async (
      world: number,
      scripts: Electron.WebSource[],
      userGesture?: boolean
    ) => {
      if (!userGesture) {
        throw new Error('Supplier link activation requires a user gesture')
      }
      return runInNewContext(scripts[0]?.code ?? '', world === 0 ? mainWorld : isolatedWorld)
    }
  }
  expect(
    await activateSupplierRenderedLoginLink(
      contents,
      'https://orders.example.com/shop',
      'https://orders.example.com/account/signin/'
    )
  ).toBe(true)
  expect(destination).toBe('https://identity.example.com/web/signin')
})

it('leaves competing, cross-origin and transient rendered login links unselected', () => {
  expect(
    supplierRenderedLoginDestination(
      [
        { href: '/account/signin', label: 'Me connecter' },
        { href: '/other/login', label: 'Autre compte' }
      ],
      'https://orders.example.com/shop',
      'https://orders.example.com'
    )
  ).toBeNull()
  expect(
    supplierRenderedLoginDestination(
      [
        { href: 'https://unobserved.example.net/signin', label: 'Me connecter' },
        { href: '/account/signin?code=synthetic', label: 'Connexion' }
      ],
      'https://orders.example.com/shop',
      'https://orders.example.com'
    )
  ).toBeNull()
})

it('follows a rendered login link to a sibling host of the supplier domain', () => {
  expect(
    supplierRenderedLoginDestination(
      [{ href: 'https://idam.fournisseur.fr/web/signin', label: 'Se connecter' }],
      'https://shop.fournisseur.fr/shop',
      'https://shop.fournisseur.fr'
    )
  ).toBe('https://idam.fournisseur.fr/web/signin')
  expect(
    supplierRenderedLoginDestination(
      [
        { href: 'https://idam.fournisseur.fr/web/signin', label: 'Se connecter' },
        { href: '/connexion', label: 'Mon compte' }
      ],
      'https://shop.fournisseur.fr/shop',
      'https://shop.fournisseur.fr'
    )
  ).toBe('https://shop.fournisseur.fr/connexion')
  expect(
    supplierRenderedLoginDestination(
      [{ href: 'https://www.fournisseur.fr/', label: 'Se connecter' }],
      'https://shop.fournisseur.fr/shop',
      'https://shop.fournisseur.fr'
    )
  ).toBeNull()
})
