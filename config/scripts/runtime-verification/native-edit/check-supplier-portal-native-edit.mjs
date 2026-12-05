import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { _electron as electron } from 'playwright-core'
import {
  awaitPublicationCapturePhase,
  closePublicationApplication
} from '../../desktop-distribution/store-publication/store-publication-capture-phases.mjs'

assert.equal(process.platform, 'darwin', 'Native clipboard fixture requires macOS CI')
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Native clipboard fixture is CI-only')
assert.equal(process.env.RUNNER_OS, 'macOS', 'Native clipboard fixture requires macOS CI')
assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1', 'Native clipboard fixture must stay hidden')

const repo = resolve(import.meta.dirname, '../../../..')
const output = resolve(repo, '.build/pegolotti-native-edit-ci.noindex')
await mkdir(output, { recursive: true })
const scratch = await mkdtemp(resolve(output, 'run-'))
const bundle = resolve(scratch, 'supplier-portal-fixture.cjs')
const report = {
  schemaVersion: 1,
  sourceCommit: process.env.GITHUB_SHA,
  passed: false,
  emailPasted: false,
  passwordPasted: false,
  renderedObservationVerified: false,
  renderedNetworkVerified: false,
  publicLoginSelectionVerified: false,
  publicCookieTransportVerified: false,
  closedNormally: false
}
const require = createRequire(import.meta.url)
let application

try {
  await build({
    entryPoints: [resolve(import.meta.dirname, 'supplier-portal-native-edit-fixture.mjs')],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron']
  })
  await writeFile(resolve(scratch, 'package.json'), '{"type":"commonjs"}\n')
  await build({
    entryPoints: [
      resolve(repo, 'src/main/pegolotti/database-worker/pegolotti-database-worker-entry.ts')
    ],
    outfile: resolve(scratch, 'pegolotti-database-worker-entry.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs'
  })
  const environment = { ...process.env }
  delete environment.ELECTRON_RUN_AS_NODE
  application = await electron.launch({
    executablePath: require('electron'),
    args: [bundle, `--user-data-dir=${resolve(scratch, 'profile.noindex')}`],
    env: environment,
    cwd: repo,
    timeout: 30000
  })
  await awaitPublicationCapturePhase('fixture-ready', () =>
    application.evaluate(async () => {
      await globalThis.supplierPortalNativeEditFixture.assertReady()
    })
  )
  const page = await application.firstWindow({ timeout: 30000 })
  page.setDefaultTimeout(10000)
  for (const [field, value] of [
    ['email', 'restaurant.fixture@example.invalid'],
    ['password', 'FICTITIOUS-NON-SECRET-PASTE']
  ]) {
    await page.locator(`#${field}`).focus()
    await awaitPublicationCapturePhase(
      'native-paste',
      () =>
        application.evaluate(({ clipboard }, text) => {
          globalThis.supplierPortalNativeEditFixture.assertHidden()
          clipboard.writeText(text)
          globalThis.supplierPortalNativeEditFixture.paste()
        }, value),
      10000
    )
    await page.waitForFunction(
      ({ id, expected }) => document.getElementById(id)?.value === expected,
      { id: field, expected: value },
      { timeout: 10000 }
    )
    assert.equal(await page.locator(`#${field}`).inputValue(), value)
    report[field === 'email' ? 'emailPasted' : 'passwordPasted'] = true
  }
  report.renderedObservationVerified = await awaitPublicationCapturePhase(
    'rendered-observation',
    () =>
      application.evaluate(async () =>
        globalThis.supplierPortalNativeEditFixture.verifyRenderedObservation()
      ),
    60000
  )
  report.renderedNetworkVerified = await awaitPublicationCapturePhase(
    'rendered-network',
    () =>
      application.evaluate(async () =>
        globalThis.supplierPortalNativeEditFixture.verifyRenderedNetwork()
      ),
    60000
  )
  report.publicCookieTransportVerified = await awaitPublicationCapturePhase(
    'public-cookie-transport',
    () =>
      application.evaluate(async () =>
        globalThis.supplierPortalNativeEditFixture.verifyPublicCookieTransport()
      ),
    30000
  )
  report.publicLoginSelectionVerified = await awaitPublicationCapturePhase(
    'public-login-selection',
    () =>
      application.evaluate(async () =>
        globalThis.supplierPortalNativeEditFixture.verifyPublicLoginSelection()
      ),
    60000
  )
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error)
  process.exitCode = 1
} finally {
  if (application) {
    try {
      await awaitPublicationCapturePhase(
        'clipboard-cleanup',
        () =>
          application.evaluate(({ clipboard }) => {
            globalThis.supplierPortalNativeEditFixture.assertHidden()
            clipboard.clear()
          }),
        10000
      )
    } catch (error) {
      report.cleanupFailure = error instanceof Error ? error.message : String(error)
      process.exitCode = 1
    } finally {
      try {
        await closePublicationApplication(application)
        report.closedNormally = true
      } catch (error) {
        report.closeFailure = error instanceof Error ? error.message : String(error)
        process.exitCode = 1
      }
    }
  }
  report.passed =
    !report.failure &&
    !report.cleanupFailure &&
    !report.closeFailure &&
    report.emailPasted &&
    report.passwordPasted &&
    report.renderedObservationVerified &&
    report.renderedNetworkVerified &&
    report.publicLoginSelectionVerified &&
    report.publicCookieTransportVerified &&
    report.closedNormally
  await writeFile(resolve(scratch, 'result.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify(report))
}
