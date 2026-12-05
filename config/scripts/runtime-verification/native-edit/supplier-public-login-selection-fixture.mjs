import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { session } from 'electron'
import { electronHttpClient } from '../../../../src/main/host/electron-http-client.ts'
import { getMainHttpClient, setMainHttpClient } from '../../../../src/main/network/http-client.ts'
import { getOrcaProfileDirectory } from '../../../../src/main/orca-profiles/profile-storage-paths.ts'
import { SupplierLoginDestinationController } from '../../../../src/main/pegolotti/supplier-login-destination-controller.ts'
import {
  SupplierLoginDestinationStore,
  disposeSupplierLoginDestinationStorage
} from '../../../../src/main/pegolotti/database-worker/supplier-login-destination-client.ts'

const cookies = async (browserSession, origin) =>
  (await browserSession.cookies.get({ url: origin }))
    .map(({ name, value }) => ({ name, value }))
    .sort((left, right) => left.name.localeCompare(right.name))

const seed = async (browserSession, origin) => {
  for (const [name, value] of [
    ['fixture_csrf', 'FICTITIOUS-CSRF-STABLE'],
    ['fixture_session', 'FICTITIOUS-SESSION-STABLE']
  ]) {
    await browserSession.cookies.set({ url: origin, name, value, secure: false, path: '/' })
  }
}

export async function verifyPublicCookieTransport() {
  const supplierSession = session.fromPartition(`supplier-public-login-${randomUUID()}`)
  const browserSessions = [session.defaultSession, supplierSession]
  const publicPaths = new Set()
  let serverFailure
  const server = createServer((request, response) => {
    try {
      assert.equal(request.method, 'GET')
      if (request.url === '/cookie-control') {
        const received = request.headers.cookie ?? ''
        assert.ok(received.split(/;\s*/).includes('fixture_session=FICTITIOUS-SESSION-STABLE'))
        assert.ok(received.split(/;\s*/).includes('fixture_csrf=FICTITIOUS-CSRF-STABLE'))
      } else {
        assert.equal(request.headers.cookie, undefined, 'Public transport must omit every cookie')
        publicPaths.add(request.url)
      }
      response.setHeader('content-type', 'text/html')
      response.setHeader('set-cookie', [
        'fixture_csrf=FICTITIOUS-CSRF-ROTATED; Path=/',
        'fixture_session=FICTITIOUS-SESSION-ROTATED; Path=/'
      ])
      if (request.url === '/start') {
        response.writeHead(302, { location: '/login' })
        response.end()
      } else {
        assert.ok(['/cookie-control', '/login'].includes(request.url))
        response.end('<!doctype html><form><input type="password"></form>')
      }
    } catch (error) {
      serverFailure = error
      response.writeHead(500)
      response.end('Fixture refused')
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  try {
    for (const browserSession of browserSessions) {
      await seed(browserSession, origin)
      const control = await browserSession.fetch(`${origin}/cookie-control`, {
        credentials: 'include'
      })
      assert.equal(control.status, 200)
      await control.text()
      await browserSession.cookies.flushStore()
      assert.deepEqual(await cookies(browserSession, origin), [
        { name: 'fixture_csrf', value: 'FICTITIOUS-CSRF-ROTATED' },
        { name: 'fixture_session', value: 'FICTITIOUS-SESSION-ROTATED' }
      ])
      await seed(browserSession, origin)
    }
    const publicGet = electronHttpClient.fetchPublicGet
    assert.ok(publicGet)
    const redirect = await publicGet(`${origin}/start`)
    assert.equal(redirect.status, 302)
    const target = new URL(redirect.headers.get('location'), origin)
    assert.equal(target.href, `${origin}/login`)
    const login = await publicGet(target.href)
    assert.equal(login.status, 200)
    assert.ok((await login.text()).includes('<input type="password">'))
    assert.equal(serverFailure, undefined)
    assert.deepEqual([...publicPaths].sort(), ['/login', '/start'])
    for (const browserSession of browserSessions) {
      await browserSession.cookies.flushStore()
      assert.deepEqual(await cookies(browserSession, origin), [
        { name: 'fixture_csrf', value: 'FICTITIOUS-CSRF-STABLE' },
        { name: 'fixture_session', value: 'FICTITIOUS-SESSION-STABLE' }
      ])
    }
    return true
  } finally {
    try {
      for (const browserSession of browserSessions) {
        await browserSession.cookies.remove(origin, 'fixture_csrf')
        await browserSession.cookies.remove(origin, 'fixture_session')
      }
    } finally {
      server.closeAllConnections()
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  }
}

export async function verifyPublicLoginSelection() {
  const origin = 'https://example.com'
  const profileId = `public-login-fixture-${randomUUID()}`
  const root = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
  const browserSession = session.defaultSession
  const previousClient = getMainHttpClient()
  const lifetime = new AbortController()
  const publicPaths = new Set()
  const fixture = (request) => {
    const url = new URL(request.url)
    assert.equal(url.origin, origin)
    assert.equal(request.method, 'GET')
    publicPaths.add(url.pathname)
    const headers = new Headers({ 'content-type': 'text/html' })
    if (url.pathname === '/start') {
      headers.set('location', `${origin}/landing`)
      return new Response(null, { status: 302, headers })
    }
    assert.ok(['/landing', '/connexion', '/saved'].includes(url.pathname))
    return new Response(
      url.pathname === '/landing'
        ? '<!doctype html><a href="/connexion">Mon compte</a>'
        : '<!doctype html><form method="post"><input type="password" name="password"></form>',
      { headers }
    )
  }
  browserSession.protocol.handle('https', fixture)
  try {
    setMainHttpClient(electronHttpClient)
    const policy = {
      name: 'Fournisseur synthétique',
      origin,
      loginUrl: `${origin}/start`,
      partition: 'unused-public-selection',
      readUrl: () => null
    }
    const controller = () =>
      new SupplierLoginDestinationController(profileId, policy, lifetime.signal)
    const discovered = controller()
    assert.equal(await discovered.select(), `${origin}/connexion`)
    assert.equal(discovered.status(), 'discovered')
    const store = new SupplierLoginDestinationStore(root)
    assert.equal(await store.readLoginDestination(origin), null)
    await store.rememberLoginDestination({ origin, path: '/saved' })
    const saved = controller()
    assert.equal(await saved.select(), `${origin}/saved`)
    assert.equal(saved.status(), 'verified')
    assert.deepEqual([...publicPaths].sort(), ['/connexion', '/landing', '/saved', '/start'])
    return true
  } finally {
    lifetime.abort()
    disposeSupplierLoginDestinationStorage(root)
    setMainHttpClient(previousClient)
    browserSession.protocol.unhandle('https')
  }
}
