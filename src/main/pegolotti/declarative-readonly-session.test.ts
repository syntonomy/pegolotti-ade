import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { createDeclarativeSupplierSession } from './declarative-supplier-session'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalRedirectError } from './supplier-portal-http-request'

const portal = vi.hoisted((): { redirect?: string } => ({}))

vi.mock('electron', () => ({
  BrowserWindow: class {},
  session: {
    fromPartition: () =>
      Object.assign(new EventEmitter(), {
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
        webRequest: { onBeforeRequest() {}, onHeadersReceived() {} }
      })
  },
  net: {
    request: ({ url }: { url: string }) => {
      const respond = () =>
        request.emit(
          'response',
          Object.assign(Readable.from([Buffer.from('{"read":true}')]), {
            statusCode: 200,
            headers: { 'content-type': 'application/json' }
          })
        )
      const request = Object.assign(new EventEmitter(), {
        abort() {},
        setHeader() {},
        followRedirect: respond,
        end() {
          if (portal.redirect && new URL(url).pathname === '/account') {
            request.emit('redirect', 302, 'GET', portal.redirect)
          } else {
            respond()
          }
        }
      })
      return request
    }
  }
}))

beforeEach(() => {
  portal.redirect = undefined
})

it('allows declared catalogue reads and refuses destructive GET paths and writes in read-only mode', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur fictif',
    origin: 'https://read-only.example.com',
    loginPath: '/login',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    routes: { account: '/account', catalogue: '/catalogue' },
    invoiceImport: { mode: 'manual', reason: 'Import manuel.' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'Aucun panier vérifié.' },
    recipe: {
      account: { id: 'fixture-account' },
      catalogueFirst: { products: [], nextCursor: null }
    }
  })
  for (const account of ['/logout', '/api/delete', '/api/add']) {
    const session = createDeclarativeSupplierSession(
      'readonly-fixture',
      'connector-1234567890abcdef',
      {
        ...manifest,
        routes: { ...manifest.routes, account }
      }
    )
    try {
      expect(await (await session.read('/catalogue')).json()).toEqual({ read: true })
      await expect(session.read(account)).rejects.toThrow()
      await expect(session.postJson('/catalogue', {})).rejects.toThrow()
    } finally {
      session.close()
    }
  }
})

it('requires a new login for its declared login redirect and keeps other redirects refused', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur fictif',
    origin: 'https://read-only.example.com',
    loginPath: '/login',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    routes: { account: '/account', catalogue: '/catalogue' },
    invoiceImport: { mode: 'manual', reason: 'Import manuel.' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'Aucun panier vérifié.' },
    recipe: {
      account: { id: 'fixture-account' },
      catalogueFirst: { products: [], nextCursor: null }
    }
  })
  const session = createDeclarativeSupplierSession(
    'expired-session-fixture',
    'connector-1234567890abcdef',
    manifest
  )
  try {
    portal.redirect = 'https://read-only.example.com/login?back=%2Faccount'
    await expect(session.readJson('/account')).rejects.toBeInstanceOf(SupplierLoginRequired)
    portal.redirect = 'https://read-only.example.com/unobserved'
    await expect(session.readJson('/account')).rejects.toBeInstanceOf(SupplierPortalRedirectError)
  } finally {
    session.close()
  }
})
