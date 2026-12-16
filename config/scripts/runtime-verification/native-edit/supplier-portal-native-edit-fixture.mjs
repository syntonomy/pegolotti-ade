import assert from 'node:assert/strict'
import { app, session } from 'electron'
import { createSupplierPortalWindow } from '../../../../src/main/pegolotti/supplier-portal-window.ts'
import { resolveNativeEditTarget } from '../../../../src/main/menu/app-menu-selection-item.ts'
import { SupplierPortalSession } from '../../../../src/main/pegolotti/supplier-portal-session.ts'
import { verifyRenderedNetwork } from './supplier-rendered-network-fixture.mjs'
import {
  verifyPublicCookieTransport,
  verifyPublicLoginSelection
} from './supplier-public-login-selection-fixture.mjs'
import { ElectronAppEnvironment } from '../../../../src/main/host/electron-app-environment.ts'
import { setAppEnvironment } from '../../../../src/shared/app-lifecycle/app-environment.ts'

assert.equal(process.platform, 'darwin')
assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_OS, 'macOS')
assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')

let portal
const readyPromise = app.whenReady().then(async () => {
  setAppEnvironment(new ElectronAppEnvironment())
  const browserSession = session.fromPartition('supplier-native-edit-ci')
  browserSession.setPermissionCheckHandler(() => false)
  browserSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  portal = createSupplierPortalWindow('Supplier edit fixture', browserSession, () => false)
  await portal.loadURL(
    `data:text/html,${encodeURIComponent('<!doctype html><html lang="en"><title>Supplier edit fixture</title><label>Email<input id="email" type="email"></label><label>Password<input id="password" type="password"></label></html>')}`
  )
})

export async function assertReady() {
  await readyPromise
  assertHidden()
  const preferences = portal.webContents.getLastWebPreferences()
  assert.equal(preferences.sandbox, true)
  assert.equal(preferences.contextIsolation, true)
  assert.equal(preferences.nodeIntegration, false)
  assert.ok(!preferences.preload)
}

export function assertHidden() {
  assert.ok(portal && !portal.isDestroyed())
  assert.equal(portal.isVisible(), false)
  assert.equal(portal.isFocused(), false)
}

export function paste() {
  assertHidden()
  const target = resolveNativeEditTarget(portal)
  assert.equal(target, portal.webContents, 'Supplier portal must own native editing')
  target.paste()
}

export async function verifyRenderedObservation() {
  assertHidden()
  const origin = 'https://supplier.native-edit.invalid'
  const sessions = new Set()
  let submitted = false
  let announceSlow
  const slowStarted = new Promise((resolve) => {
    announceSlow = resolve
  })
  const fixture = (request) => {
    const url = new URL(request.url)
    assert.equal(url.origin, origin)
    if (request.method !== 'GET') {
      submitted ||= url.pathname === '/checkout/submit'
      return new Response('Write refused', { status: 409 })
    }
    if (url.pathname === '/slow') {
      announceSlow()
      return new Promise(() => {})
    }
    if (url.pathname === '/catalogue-data') {
      return Response.json({
        products: [{ name: 'Carottes', price: 12.4 }],
        accessToken: 'FICTITIOUS-ACCESS-SECRET',
        callback: '/callback?code=FICTITIOUS-CODE&state=FICTITIOUS-STATE'
      })
    }
    return new Response(
      `<!doctype html><html><title>Supplier observation fixture</title>
      <body><main id="catalogue"></main>
      <input type="text" value="FICTITIOUS-DOM-SECRET">
      <input type="password" style="display:none" value="FICTITIOUS-PASSWORD">
      <a href="/next?segment=FICTITIOUS-PRIVATE-QUERY">Continue</a>
      <form method="GET" action="/shop"><input type="search" name="q"></form>
      <script>fetch('/catalogue-data?segment=grossistes&token=FICTITIOUS-QUERY-TOKEN&__t=1')
        .then(response => response.json()).then(data => {
          const item = data.products[0];
          document.getElementById('catalogue').textContent = item.name + ' ' + item.price;
        });fetch('/cart/add', {method:'POST', body:'fictitious'}).catch(() => {});
        fetch('/checkout/submit', {method:'POST', body:'fictitious'}).catch(() => {});</script>
      </body></html>`,
      { headers: { 'content-type': 'text/html' } }
    )
  }
  const register = (_event, contents) => {
    if (!sessions.has(contents.session)) {
      sessions.add(contents.session)
      contents.session.protocol.handle('https', fixture)
    }
  }
  app.on('web-contents-created', register)
  const supplier = new SupplierPortalSession('rendered-fixture-profile', {
    partition: 'rendered-fixture',
    name: 'Supplier fixture',
    origin,
    loginUrl: `${origin}/shop`,
    readUrl: (value) => {
      const url = URL.parse(value)
      return url?.origin === origin ? url : null
    }
  })
  const context = {
    profileId: 'rendered-fixture-profile',
    scope: 'fixture-task:fixture-dispatch',
    signal: new AbortController().signal,
    isCurrent: () => true
  }
  try {
    await assert.rejects(
      supplier.observeRenderedPage(
        { kind: 'open', url: `${origin}/shop` },
        {
          ...context,
          profileId: 'different-profile'
        }
      )
    )
    await assert.rejects(
      supplier.observeRenderedPage({ kind: 'open', url: 'https://outside.invalid/shop' }, context)
    )
    const observed = await supplier.observeRenderedPage(
      { kind: 'open', url: `${origin}/shop` },
      context
    )
    assert.equal(observed.status, 'observed')
    assert.ok(observed.text.includes('Carottes 12.4'))
    const json = observed.responses.find((response) => response.url === `${origin}/catalogue-data`)
    assert.deepEqual(json?.body.value.products, [{ name: 'Carottes', price: 12.4 }])
    assert.deepEqual(json.queryKeys, ['segment', '__t'])
    assert.equal(json.query, '?segment=grossistes&token=[masqué]&__t=1')
    assert.ok(!JSON.stringify(observed).includes('FICTITIOUS-'))
    assert.equal(submitted, false)
    assert.deepEqual(
      observed.blocked.map(({ method, url, reason }) => ({ method, url, reason })),
      [{ method: 'POST', url: `${origin}/checkout/submit`, reason: 'order-submission' }]
    )
    const next = observed.links.find((link) => link.url === `${origin}/next`)
    const followed = await supplier.observeRenderedPage(
      { kind: 'follow', reference: next.reference },
      context
    )
    assert.equal(followed.url, `${origin}/next`)
    assert.deepEqual(followed.queryKeys, ['segment'])
    const controller = new AbortController()
    const cancelled = supplier.observeRenderedPage(
      { kind: 'open', url: `${origin}/slow` },
      {
        ...context,
        signal: controller.signal
      }
    )
    await slowStarted
    controller.abort()
    await assert.rejects(cancelled)
    assertHidden()
    return true
  } finally {
    supplier.close()
    app.off('web-contents-created', register)
    for (const browserSession of sessions) {
      browserSession.protocol.unhandle('https')
    }
  }
}

Object.defineProperty(globalThis, 'supplierPortalNativeEditFixture', {
  value: Object.freeze({
    assertReady,
    assertHidden,
    paste,
    verifyRenderedObservation,
    verifyRenderedNetwork,
    verifyPublicCookieTransport,
    verifyPublicLoginSelection
  })
})
