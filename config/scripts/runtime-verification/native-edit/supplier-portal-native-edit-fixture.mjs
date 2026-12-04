import assert from 'node:assert/strict'
import { app, session } from 'electron'
import { createSupplierPortalWindow } from '../../../../src/main/pegolotti/supplier-portal-window.ts'
import { resolveNativeEditTarget } from '../../../../src/main/menu/app-menu-selection-item.ts'

assert.equal(process.platform, 'darwin')
assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_OS, 'macOS')
assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')

let portal
const readyPromise = app.whenReady().then(async () => {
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

Object.defineProperty(globalThis, 'supplierPortalNativeEditFixture', {
  value: Object.freeze({ assertReady, assertHidden, paste })
})
