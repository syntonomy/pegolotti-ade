import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  _electron,
  assertPublicationHidden,
  inspectPublicationRuntime,
  ownPublicationProfile,
  publicationLaunchOptions,
  readCaptureSpec
} from './store-publication-runtime.mjs'
import { capturePublicationScenes } from './store-publication-scenes.mjs'
import { qualifyPublicationCsv, seedPublicationBusiness } from './seed-store-publication.mjs'

export async function captureStorePublication(spec) {
  const platform = spec.channel === 'mac-app-store' ? 'macos' : 'windows'
  const report = {
    schemaVersion: 1,
    status: 'unreviewed-draft',
    startedAt: new Date().toISOString(),
    channel: spec.channel,
    runtimeKind: spec.runtimeKind,
    version: spec.version,
    sourceCommit: spec.sourceCommit,
    theme: spec.theme,
    packageQualified: false,
    artifact: spec.artifactPath ? { path: spec.artifactPath, sha256: spec.artifactSha256 } : null,
    screenshots: {},
    runs: [],
    limitations: [
      'All screenshots need visual review before reviewed may become true.',
      'The driver never connects a supplier or fabricates an assistant response.',
      'Native invoice import, save dialogs and sandbox folder grants remain unqualified.',
      'CSV generation and optional PDF staging exercise public APIs only.',
      'Store previews must be regenerated from the final installed Store package.'
    ]
  }
  await mkdir(spec.outputDirectory, { recursive: true, mode: 0o700 })
  const reportPath = join(spec.outputDirectory, `${platform}-capture-manifest.json`)
  for (const locale of spec.locales) {
    const ownership = await ownPublicationProfile(spec, locale)
    const directory = join(spec.outputDirectory, platform, locale)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const run = { locale, profilePath: ownership.profilePath, checks: {} }
    report.runs.push(run)
    let application
    try {
      application = await _electron.launch(publicationLaunchOptions(spec, ownership))
      run.runtime = await inspectPublicationRuntime(application, spec, ownership)
      const page = await application.firstWindow()
      page.setDefaultTimeout(30000)
      const rendererErrors = []
      page.on('pageerror', (error) => rendererErrors.push(error.message))
      await page.waitForFunction(() => Boolean(window.api?.pegolotti?.snapshot))
      await page.evaluate(() => window.api.app.awaitFirstWindowStartupServices())
      await page.evaluate((settings) => window.api.settings.set(settings), {
        uiLanguage: locale === 'fr-FR' ? 'fr' : 'en',
        theme: spec.theme
      })
      await page.waitForFunction(
        async (uiLanguage) => (await window.api.settings.get()).uiLanguage === uiLanguage,
        locale === 'fr-FR' ? 'fr' : 'en'
      )
      const cdp = await page.context().newCDPSession(page)
      const viewport =
        platform === 'macos'
          ? { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }
          : { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }
      await cdp.send('Emulation.setDeviceMetricsOverride', viewport)
      await page.waitForFunction(
        () =>
          window.api.pegolotti
            .commercialExtensions()
            .then((modules) =>
              ['stocks', 'recipes', 'pos'].every((id) =>
                modules.some((module) => module.id === id && module.status === 'active')
              )
            ),
        null
      )
      const readiness = await page.evaluate(() => window.api.pegolotti.codexReadiness())
      if (spec.mode !== 'capture-owned') {
        assert.equal(
          readiness.account,
          'not_signed_in',
          'A fresh profile must not reuse a Codex account'
        )
        run.seed = await seedPublicationBusiness(page, locale, spec.recipeImportFile)
        await writeFile(
          join(ownership.profilePath, 'publication-seed.json'),
          JSON.stringify(run.seed),
          { flag: 'wx', mode: 0o600 }
        )
      } else {
        run.seed = JSON.parse(
          await readFile(join(ownership.profilePath, 'publication-seed.json'), 'utf8')
        )
      }
      if (spec.mode === 'seed-only') {
        run.status = 'seeded-app-closed-before-offline-supplier-import'
        continue
      }
      const result = await capturePublicationScenes(application, page, spec, locale, directory)
      report.screenshots[`${platform}/${locale}`] = result.assets
      run.pending = result.pending
      run.supplemental = result.supplemental
      run.businessCounts = Object.fromEntries(
        ['factures', 'catalogue', 'magasin', 'stocks', 'recettes'].map((key) => [
          key,
          result.facts[key].length
        ])
      )
      const csv = await qualifyPublicationCsv(page, run.seed.profileId)
      await writeFile(join(directory, 'sandbox-report.csv'), csv.csv, { mode: 0o600 })
      run.checks.csv = { status: 'generated', scope: csv.scope, ticketCount: csv.ticketCount }
      run.checks.recipePdfStaging = run.seed.recipeImport ?? {
        status: 'not-run',
        reason: 'No fictional one-page PDF was supplied'
      }
      run.checks.rendererErrors = rendererErrors
      assert.deepEqual(rendererErrors, [], 'The renderer reported an uncaught error')
      await assertPublicationHidden(application)
      run.status = 'captured-unreviewed'
    } catch (error) {
      run.status = 'failed'
      run.error = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      if (application) {
        await application.close()
      }
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
    }
  }
  return { reportPath, report }
}

async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--help') {
    console.log('node capture-store-publication.mjs --spec=/absolute/capture-spec.json')
    return
  }
  assert(process.argv.length === 3 && process.argv[2].startsWith('--spec='))
  const spec = await readCaptureSpec(resolve(process.argv[2].slice('--spec='.length)))
  const { reportPath, report } = await captureStorePublication(spec)
  console.log(
    JSON.stringify({
      reportPath,
      status: report.status,
      captures: Object.values(report.screenshots).reduce((sum, assets) => sum + assets.length, 0)
    })
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
