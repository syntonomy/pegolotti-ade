import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  SupplierLoginDestinationStore,
  disposeSupplierLoginDestinationStorage
} from './database-worker/supplier-login-destination-client'
import { resolveSupplierLoginDestination } from './supplier-login-destination'

const roots: string[] = []
const origin = 'https://grossiste.example.com'
const login = '<form method="post"><input name="email"><input type="password"></form>'

afterEach(async () => {
  for (const root of roots.splice(0)) {
    disposeSupplierLoginDestinationStorage(root)
    await rm(root, { recursive: true, force: true })
  }
})

async function storage() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'supplier-login-destination-'))
  roots.push(root)
  return { root, store: new SupplierLoginDestinationStore(root) }
}

function readPages(pages: Record<string, string>) {
  return async (url: string) => {
    const html = pages[url]
    if (html === undefined) {
      throw new Error('This fixture has no page at that destination.')
    }
    return { url, html }
  }
}

it('rediscovers the confirmed supplier login after reopening its profile storage', async () => {
  const { root, store } = await storage()
  expect(
    await resolveSupplierLoginDestination({
      origin,
      initialUrl: 'https://grossiste.example.com/',
      store,
      isCurrent: () => true,
      readPage: readPages({
        'https://grossiste.example.com/':
          '<a href="/espace-pro/connexion">Connexion à votre compte professionnel</a>',
        'https://grossiste.example.com/espace-pro/connexion': login
      })
    })
  ).toEqual({
    status: 'discovered',
    url: 'https://grossiste.example.com/espace-pro/connexion',
    path: '/espace-pro/connexion'
  })
  expect(await store.readLoginDestination(origin)).toBeNull()

  await store.rememberLoginDestination({ origin, path: '/espace-pro/connexion' })
  disposeSupplierLoginDestinationStorage(root)
  const reopened = new SupplierLoginDestinationStore(root)
  expect(
    await resolveSupplierLoginDestination({
      origin,
      initialUrl: 'https://grossiste.example.com/catalogue',
      store: reopened,
      isCurrent: () => true,
      readPage: readPages({
        'https://grossiste.example.com/':
          '<a href="/autre-connexion">Connexion à un autre espace</a>',
        'https://grossiste.example.com/autre-connexion': login,
        'https://grossiste.example.com/espace-pro/connexion': login
      })
    })
  ).toEqual({
    status: 'verified',
    url: 'https://grossiste.example.com/espace-pro/connexion',
    path: '/espace-pro/connexion'
  })
  expect(await reopened.readLoginDestination(origin)).toEqual({
    origin: 'https://grossiste.example.com',
    path: '/espace-pro/connexion'
  })
})

it('leaves unsafe or transient login links unselected and unremembered', async () => {
  const { store } = await storage()
  expect(
    await resolveSupplierLoginDestination({
      origin,
      initialUrl: 'https://grossiste.example.com/',
      store,
      isCurrent: () => true,
      readPage: async (url) => ({
        url,
        html:
          url === 'https://grossiste.example.com/'
            ? `<nav>
                <a href="https://autre.example.net/connexion">Connexion externe</a>
                <a href="/logout">Connexion</a>
                <a href="/payment/login">Connexion paiement</a>
                <a href="/connexion?state=synthetic-state">Connexion</a>
                <a href="/connexion?code=synthetic-code">Connexion</a>
                <a href="/connexion?token=synthetic-token">Connexion</a>
              </nav>`
            : login
      })
    })
  ).toEqual({ status: 'unsupported', url: 'https://grossiste.example.com/' })
  expect(await store.readLoginDestination(origin)).toBeNull()
})

it('reads the stable login page separately after a refused functional account redirect', async () => {
  const { store } = await storage()
  expect(
    await resolveSupplierLoginDestination({
      origin: 'https://www.mydolcedessert.fr',
      initialUrl: 'https://www.mydolcedessert.fr/',
      store,
      isCurrent: () => true,
      readPage: async (url, onRejectedRedirect) => {
        if (url === 'https://www.mydolcedessert.fr/') {
          return {
            url,
            html: '<a href="https://www.mydolcedessert.fr/mon-compte">Connexion</a>'
          }
        }
        if (url === 'https://www.mydolcedessert.fr/mon-compte') {
          onRejectedRedirect?.('https://www.mydolcedessert.fr/connexion?back=my-account')
          throw new Error('The original redirect was refused.')
        }
        if (url === 'https://www.mydolcedessert.fr/connexion') {
          return {
            url,
            html: '<form id="login-form" method="post" action="https://www.mydolcedessert.fr/connexion"><input type="email" name="email"><input type="password" name="password"></form>'
          }
        }
        throw new Error('An unapproved login URL was requested.')
      }
    })
  ).toEqual({
    status: 'discovered',
    url: 'https://www.mydolcedessert.fr/connexion',
    path: '/connexion'
  })
  expect(await store.readLoginDestination('https://www.mydolcedessert.fr')).toBeNull()
})

it('rediscovers an unavailable saved route without replacing the last confirmed destination', async () => {
  const { root, store } = await storage()
  await store.rememberLoginDestination({ origin, path: '/ancienne-connexion' })
  disposeSupplierLoginDestinationStorage(root)
  const reopened = new SupplierLoginDestinationStore(root)
  expect(
    await resolveSupplierLoginDestination({
      origin,
      initialUrl: 'https://grossiste.example.com/',
      store: reopened,
      isCurrent: () => true,
      readPage: readPages({
        'https://grossiste.example.com/':
          '<a href="/nouvelle-connexion">Connexion à votre compte</a>',
        'https://grossiste.example.com/nouvelle-connexion': login
      })
    })
  ).toEqual({
    status: 'discovered',
    url: 'https://grossiste.example.com/nouvelle-connexion',
    path: '/nouvelle-connexion'
  })
  expect(await reopened.readLoginDestination(origin)).toEqual({
    origin: 'https://grossiste.example.com',
    path: '/ancienne-connexion'
  })
})

it('preserves the starting page when two distinct login destinations are proven', async () => {
  const { store } = await storage()
  expect(
    await resolveSupplierLoginDestination({
      origin,
      initialUrl: 'https://grossiste.example.com/',
      store,
      isCurrent: () => true,
      readPage: readPages({
        'https://grossiste.example.com/':
          '<a href="/pro/connexion">Connexion professionnels</a><a href="/particuliers/connexion">Connexion particuliers</a>',
        'https://grossiste.example.com/pro/connexion': login,
        'https://grossiste.example.com/particuliers/connexion': login
      })
    })
  ).toEqual({ status: 'ambiguous', url: 'https://grossiste.example.com/' })
  expect(await store.readLoginDestination(origin)).toBeNull()
})

it('discards a login page that finishes loading after its profile is no longer current', async () => {
  const { store } = await storage()
  const entered = Promise.withResolvers<void>()
  const page = Promise.withResolvers<{ url: string; html: string }>()
  let current = true
  const pending = resolveSupplierLoginDestination({
    origin,
    initialUrl: 'https://grossiste.example.com/',
    store,
    isCurrent: () => current,
    readPage: async () => {
      entered.resolve()
      return await page.promise
    }
  })
  await entered.promise
  current = false
  page.resolve({ url: 'https://grossiste.example.com/', html: login })
  expect(await pending).toEqual({
    status: 'unavailable',
    url: 'https://grossiste.example.com/'
  })
  expect(await store.readLoginDestination(origin)).toBeNull()
})
