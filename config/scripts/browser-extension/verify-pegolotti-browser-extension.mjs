import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium, expect } from '@playwright/test'
import { WebSocket, WebSocketServer } from 'ws'

if (process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Lancez cette recette avec ORCA_BACKGROUND_LAUNCH=1.')
}
const root = resolve(import.meta.dirname, '../../..')
const directory = join(root, '.build/pegolotti-browser-validation.noindex')
await mkdir(directory, { recursive: true })
const temporary = await mkdtemp(join(directory, 'run-'))
const extension = join(temporary, 'extension')
await cp(join(root, '.build/pegolotti-browser-extension.noindex/unpacked'), extension, {
  recursive: true
})
const manifestPath = join(extension, 'manifest.json')
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
// Only this disposable copy preauthorizes the fictitious supplier in headless Chrome.
manifest.host_permissions.push('https://supplier.pegolotti.test/*')
await writeFile(manifestPath, JSON.stringify(manifest))
const bridgeFile = join(temporary, 'supplier-browser-bridge.mjs')
await build({
  entryPoints: [join(root, 'src/main/pegolotti/browser-extension/supplier-browser-bridge.ts')],
  outfile: bridgeFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external'
})
const { SupplierBrowserBridge } = await import(pathToFileURL(bridgeFile).href)
const bridge = await SupplierBrowserBridge.open(join(temporary, 'ade-profile'), () => true)
let context
let relay
let quantity = 0
let offsiteRequests = 0
const supplier = 'https://supplier.pegolotti.test'
const resultFile = join(directory, 'extension-connected.png')
try {
  await bridge.setMode('extension')
  const pairing = JSON.parse(Buffer.from(bridge.createPairing().code, 'base64url').toString())
  relay = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(relay, 'listening')
  let duplicated
  let confirmReplay
  const replayRefused = new Promise((resolve) => {
    confirmReplay = resolve
  })
  relay.on('connection', (downstream, request) => {
    const upstream = new WebSocket(pairing.endpoint, {
      headers: { Origin: request.headers.origin }
    })
    const available = once(upstream, 'open')
    let injected = false
    upstream.on('error', () => downstream.close())
    upstream.on('message', (raw) => {
      const message = JSON.parse(raw.toString())
      if (
        message.type === 'command' &&
        message.command.kind === 'request' &&
        message.command.method === 'POST'
      ) {
        duplicated = { id: message.id, raw: raw.toString() }
      }
      downstream.send(raw.toString())
    })
    downstream.on('message', async (raw) => {
      const message = JSON.parse(raw.toString())
      if (duplicated && message.id === duplicated.id) {
        if (injected) {
          confirmReplay(message)
        } else {
          injected = true
          downstream.send(duplicated.raw)
        }
      }
      await available
      upstream.send(raw.toString())
    })
    downstream.on('close', () => upstream.close())
    upstream.on('close', () => downstream.close())
  })
  const code = Buffer.from(
    JSON.stringify({
      ...pairing,
      endpoint: `ws://127.0.0.1:${relay.address().port}/pegolotti-browser`
    })
  ).toString('base64url')
  context = await chromium.launchPersistentContext(join(temporary, 'chrome-profile'), {
    executablePath: chromium.executablePath(),
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [
      '--disable-gpu',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`
    ]
  })
  await context.route('https://**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== supplier) {
      offsiteRequests++
      await route.fulfill({ contentType: 'text/html', body: '<h1>Autre origine</h1>' })
    } else if (url.pathname === '/redirect') {
      await route.fulfill({
        status: 302,
        headers: { location: 'https://other.pegolotti.test/forbidden' }
      })
    } else if (url.pathname === '/api/session') {
      await route.fulfill({
        json: {
          connected: (request.headers().cookie || '').includes('supplier_session=fixture-session')
        }
      })
    } else if (url.pathname === '/api/quantity') {
      if (request.method() === 'POST') {
        quantity += Number(request.postData())
      }
      await route.fulfill({ json: { quantity } })
    } else {
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><title>Portail de recette</title>
        <h1 id="catalogue">Chargement</h1><p>Compte de démonstration</p>
        <input type="password" value="fixture-password"><input type="hidden" value="fixture-secret">
        <input name="email" value="fixture-email"><script>document.getElementById('catalogue').textContent='Catalogue prêt'</script>`
      })
    }
  })
  await context.addCookies([
    {
      name: 'supplier_session',
      value: 'fixture-session',
      domain: 'supplier.pegolotti.test',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Lax'
    }
  ])
  const portal = await context.newPage()
  await portal.goto(`${supplier}/catalogue`)
  let [worker] = context.serviceWorkers()
  if (!worker) {
    worker = await context.waitForEvent('serviceworker')
  }
  const extensionId = new URL(worker.url()).hostname
  const popup = await context.newPage()
  await popup.setViewportSize({ width: 380, height: 600 })
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  await popup.getByLabel('Code de connexion ADE').fill(code)
  await popup.getByRole('button', { name: 'Connecter Chrome', exact: true }).click()
  await expect(popup.getByRole('status')).toHaveText('Connecté à ADE')
  await expect.poll(() => bridge.status().connected).toBe(true)
  const count = context.pages().length
  const opened = await bridge.command({ kind: 'open', url: `${supplier}/catalogue` })
  assert.equal(opened.url, `${supplier}/catalogue`)
  assert.equal(context.pages().length, count)
  const observed = await bridge.command({ kind: 'observe', url: `${supplier}/catalogue` })
  assert.match(observed.html, /Catalogue prêt/)
  assert.doesNotMatch(observed.html, /fixture-password|fixture-secret|fixture-email|<script/)
  const session = await bridge.command({
    kind: 'request',
    url: `${supplier}/api/session`,
    method: 'GET'
  })
  assert.equal(session.status, 200)
  assert.deepEqual(JSON.parse(Buffer.from(session.body, 'base64').toString()), { connected: true })
  await assert.rejects(
    bridge.command({ kind: 'request', url: 'https://unapproved.pegolotti.test/', method: 'GET' }),
    /Autorisez/
  )
  await expect(popup.getByText('ADE demande l’accès à', { exact: false })).toBeVisible()
  await assert.rejects(
    bridge.command({ kind: 'request', url: `${supplier}/redirect`, method: 'GET' }),
    /portail/
  )
  assert.equal(offsiteRequests, 0)
  const changed = await bridge.command({
    kind: 'request',
    url: `${supplier}/api/quantity`,
    method: 'POST',
    body: '1'
  })
  assert.deepEqual(JSON.parse(Buffer.from(changed.body, 'base64').toString()), { quantity: 1 })
  assert.equal((await replayRefused).ok, false)
  const state = await bridge.command({
    kind: 'request',
    url: `${supplier}/api/quantity`,
    method: 'GET'
  })
  assert.deepEqual(JSON.parse(Buffer.from(state.body, 'base64').toString()), { quantity: 1 })
  const controller = new AbortController()
  const canceled = bridge.command(
    { kind: 'evaluate', tabId: opened.tabId, expression: 'new Promise(() => {})' },
    controller.signal
  )
  controller.abort()
  await assert.rejects(canceled, /interrompue/)
  await bridge.command({ kind: 'observe', url: `${supplier}/catalogue` })
  await portal.goto('https://other.pegolotti.test/')
  await assert.rejects(
    bridge.command({ kind: 'evaluate', tabId: opened.tabId, expression: 'document.title' }),
    /page|onglet/
  )
  await popup.evaluate(() => document.fonts.ready)
  const settlePopupPaint = () =>
    popup.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
  await popup.emulateMedia({ colorScheme: 'dark' })
  // Prime Chromium's headless compositor before exporting the captures.
  await popup.screenshot({ animations: 'disabled' })
  await settlePopupPaint()
  await popup.screenshot({
    path: join(directory, 'extension-connected-dark.png'),
    animations: 'disabled'
  })
  await popup.emulateMedia({ colorScheme: 'light' })
  await settlePopupPaint()
  await popup.screenshot({ path: resultFile, animations: 'disabled' })
  await popup.getByRole('button', { name: 'Mettre en pause', exact: true }).click()
  await expect(popup.getByRole('status')).toHaveText('En pause')
  await expect.poll(() => bridge.status().connected).toBe(false)
  await popup.getByRole('button', { name: 'Reprendre', exact: true }).click()
  await expect(popup.getByRole('status')).toHaveText('Connecté à ADE')
  await popup.getByRole('button', { name: 'Déconnecter', exact: true }).click()
  await expect.poll(() => bridge.status().device).toBeNull()
  console.log(
    JSON.stringify(
      {
        result: 'passed',
        chromium: context.browser().version(),
        screenshot: resultFile,
        checked: [
          'pairing',
          'existing-session',
          'rendered-sanitized-dom',
          'origin-consent',
          'no-redirect',
          'post-no-replay',
          'cancel',
          'navigation-revocation',
          'pause-resume',
          'disconnect-revocation'
        ]
      },
      null,
      2
    )
  )
} finally {
  await context?.close()
  bridge.close()
  if (relay) {
    for (const client of relay.clients) {
      client.terminate()
    }
    await new Promise((resolve) => relay.close(resolve))
  }
  await rm(temporary, { recursive: true, force: true })
}
