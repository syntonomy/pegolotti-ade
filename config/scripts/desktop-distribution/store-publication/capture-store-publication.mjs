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
import {
  publicationSandboxSeed,
  seedSandboxPublicationSupplier
} from './store-publication-sandbox.mjs'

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
    const run = {
      locale,
      profilePath: ownership.profilePath,
      checks: {},
      applicationLaunches: 0,
      sandboxBootstrapLaunches: spec.channel === 'mac-app-store' ? 1 : 0
    }
    report.runs.push(run)
    let application
    let page
    const rendererErrors = []
    try {
      const start = async () => {
        run.applicationLaunches += 1
        application = await _electron.launch(publicationLaunchOptions(spec, ownership))
        page = await application.firstWindow()
        page.setDefaultTimeout(30000)
        page.on('pageerror', (error) => rendererErrors.push(error.message))
        await page.waitForFunction(() => Boolean(window.api?.pegolotti?.snapshot))
        await page.evaluate(() => window.api.app.awaitFirstWindowStartupServices())
        run.runtime = await inspectPublicationRuntime(application, spec, ownership)
        const preferences = {
          uiLanguage: locale === 'fr-FR' ? 'fr' : 'en',
          theme: spec.theme
        }
        await page.evaluate(async (preferences) => {
          const current = await window.api.settings.get()
          if (
            current.uiLanguage !== preferences.uiLanguage ||
            current.theme !== preferences.theme
          ) {
            await window.api.settings.set(preferences)
          }
        }, preferences)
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
              .then(
                (modules) =>
                  ['stocks', 'recipes', 'pos'].every((id) =>
                    modules.some((module) => module.id === id && module.status === 'active')
                  ) && modules.every((module) => module.status === 'active')
              ),
          null
        )
        await page.waitForFunction(async () => {
          const { activeProfileId: profileId } = await window.api.orcaProfiles.list()
          try {
            const recipes = await window.api.pegolotti.recipeArchive.recipes({
              profileId,
              limit: 1
            })
            return recipes.status === 'historical'
          } catch (error) {
            if (String(error).includes('Activez cette extension')) {
              return false
            }
            throw error
          }
        })
      }
      await start()
      if (spec.mode !== 'capture-owned') {
        await application.close()
        application = undefined
        await start()
      }
      const readiness = await page.evaluate(() => window.api.pegolotti.codexReadiness())
      if (spec.mode !== 'capture-owned') {
        assert.equal(
          readiness.account,
          'not_signed_in',
          'A fresh profile must not reuse a Codex account'
        )
        run.seed = await seedPublicationBusiness(page, locale, spec.recipeImportFile)
        if (spec.channel === 'mac-app-store') {
          await publicationSandboxSeed(application, spec, ownership, run.seed)
          await application.close()
          application = undefined
          run.sandboxBootstrapLaunches += 1
          run.supplierSeed = await seedSandboxPublicationSupplier(spec, ownership)
          if (spec.mode !== 'seed-only') {
            await start()
          }
        } else {
          await writeFile(
            join(ownership.profilePath, 'publication-seed.json'),
            JSON.stringify(run.seed),
            { flag: 'wx', mode: 0o600 }
          )
        }
      } else {
        run.seed =
          spec.channel === 'mac-app-store'
            ? await publicationSandboxSeed(application, spec, ownership)
            : JSON.parse(
                await readFile(join(ownership.profilePath, 'publication-seed.json'), 'utf8')
              )
      }
      if (spec.mode === 'seed-only') {
        run.status =
          spec.channel === 'mac-app-store'
            ? 'seeded-app-closed-after-offline-supplier-import'
            : 'seeded-app-closed-before-offline-supplier-import'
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
      if (page && !page.isClosed()) {
        const diagnosticDirectory = join(spec.outputDirectory, 'diagnostics', locale)
        await mkdir(diagnosticDirectory, { recursive: true, mode: 0o700 })
        const snapshotPath = join(diagnosticDirectory, 'failed-surface.json')
        const screenshotPath = join(diagnosticDirectory, 'failed-surface.png')
        const diagnostic = await page
          .evaluate(async () => ({
            alerts: [...document.querySelectorAll('[role="alert"]')].map(
              (element) => element.textContent
            ),
            headings: [...document.querySelectorAll('main h1')].map(
              (element) => element.textContent
            ),
            snapshot: await window.api.pegolotti.snapshot()
          }))
          .catch((failure) => ({ unavailable: String(failure) }))
        await writeFile(snapshotPath, JSON.stringify(diagnostic, null, 2), { mode: 0o600 })
        await assertPublicationHidden(application)
        await writeFile(
          screenshotPath,
          await page.screenshot({ fullPage: false, animations: 'disabled' }),
          { mode: 0o600 }
        )
        run.diagnostics = { snapshotPath, screenshotPath }
      }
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
