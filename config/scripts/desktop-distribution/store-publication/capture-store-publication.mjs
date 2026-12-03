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
import {
  createPublicationCapturePhases,
  closePublicationApplication,
  awaitPublicationCapturePhase,
  awaitPublicationCaptureCondition
} from './store-publication-capture-phases.mjs'
import {
  qualifyPublicationCsv,
  readPublicationBusinessPreflight,
  seedPublicationBusiness
} from './seed-store-publication.mjs'
import {
  publicationSandboxSeed,
  seedSandboxPublicationSupplier
} from './store-publication-sandbox.mjs'
import {
  observesPublicationWindowsClose,
  observePublicationWindowsClose
} from './store-publication-windows-close.mjs'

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
  const phases = createPublicationCapturePhases(report, reportPath)
  for (const locale of spec.locales) {
    const run = {
      locale,
      checks: {},
      pluginChanges: [],
      pluginChangesDropped: 0,
      codexReadinessHistory: [],
      rendererErrorDiagnostics: [],
      rendererErrorDiagnosticsDropped: 0,
      applicationLaunches: 0,
      sandboxBootstrapLaunches: spec.channel === 'mac-app-store' ? 1 : 0
    }
    report.runs.push(run)
    const step = (name, operation, timeoutMs = 45000) =>
      phases.run(name, operation, { timeoutMs, locale, launch: run.applicationLaunches })
    const directory = join(spec.outputDirectory, platform, locale)
    let ownership, application, page, failure
    let closeAttempted = false
    let launchRuntimeVerified = false
    const rendererErrors = []
    const close = async (name) => {
      closeAttempted = true
      let observer
      let observerFailure
      if (launchRuntimeVerified && observesPublicationWindowsClose(spec, ownership)) {
        try {
          observer = await step(
            `${name}-observers`,
            () =>
              observePublicationWindowsClose(application, spec, ownership, run.applicationLaunches),
            10000
          )
          run.windowsCloseDiagnostics ??= []
          run.windowsCloseDiagnostics.push(observer.diagnostics)
        } catch (error) {
          observerFailure = error
        }
      }
      await step(
        name,
        async () => {
          try {
            const closeApplication = () => closePublicationApplication(application)
            await (observer ? observer.watchClose(closeApplication) : closeApplication())
          } catch (error) {
            await observer?.closed(error)
            throw error
          }
          await observer?.closed()
        },
        65000
      )
      application = undefined
      if (observerFailure) {
        throw observerFailure
      }
    }
    try {
      ownership = await step('own-profile', () => ownPublicationProfile(spec, locale), 120000)
      run.profilePath = ownership.profilePath
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const start = async () => {
        run.applicationLaunches += 1
        launchRuntimeVerified = false
        application = await step(
          'launch',
          () => _electron.launch(publicationLaunchOptions(spec, ownership)),
          65000
        )
        closeAttempted = false
        page = await step('first-window', () => application.firstWindow({ timeout: 30000 }), 35000)
        page.setDefaultTimeout(30000)
        const launch = run.applicationLaunches
        page.on('pageerror', (error) => {
          rendererErrors.push(error.message)
          if (run.rendererErrorDiagnostics.length === 32) {
            run.rendererErrorDiagnosticsDropped += 1
            return
          }
          const diagnostic = {
            at: new Date().toISOString(),
            launch,
            phase: report.lastPhase?.name ?? null,
            stack: (error.stack ?? '')
              .split('\n')
              .filter((line) => /^\s+at /.test(line))
              .slice(0, 12)
              .map((line) => line.replace(/[?#][^\s)]*/g, '').slice(0, 512))
          }
          run.rendererErrorDiagnostics.push(diagnostic)
          console.error(JSON.stringify({ event: 'pegolotti-store-renderer-error', ...diagnostic }))
        })
        await step(
          'renderer-api-ready',
          () => page.waitForFunction(() => Boolean(window.api?.pegolotti?.snapshot)),
          35000
        )
        await step('capture-observers', async () => {
          await page.exposeFunction('publicationCapturePluginChanged', (change) => {
            const event = {
              at: new Date().toISOString(),
              launch,
              contentPacksChanged: change.contentPacksChanged === true
            }
            if (run.pluginChanges.length === 128) {
              run.pluginChanges.shift()
              run.pluginChangesDropped += 1
            }
            run.pluginChanges.push(event)
            if (run.pluginChangesDropped === 0) {
              console.log(JSON.stringify({ event: 'pegolotti-store-plugin-change', ...event }))
            }
          })
          await page.exposeFunction('publicationCaptureCodexReadiness', (readiness) => {
            run.codexReadiness = readiness
            const last = run.codexReadinessHistory.at(-1)
            if (
              last?.launch !== launch ||
              JSON.stringify(last.readiness) !== JSON.stringify(readiness)
            ) {
              if (run.codexReadinessHistory.length === 32) {
                run.codexReadinessHistory.shift()
              }
              run.codexReadinessHistory.push({ at: new Date().toISOString(), launch, readiness })
              console.log(
                JSON.stringify({ event: 'pegolotti-store-codex-readiness', launch, readiness })
              )
            }
          })
          await page.evaluate(() => {
            window.api.plugins.onChanged((change) => window.publicationCapturePluginChanged(change))
          })
        })
        await step(
          'startup-services',
          () => page.evaluate(() => window.api.app.awaitFirstWindowStartupServices()),
          30000
        )
        run.runtime = await step(
          'runtime-provenance',
          () => inspectPublicationRuntime(application, spec, ownership),
          60000
        )
        launchRuntimeVerified = true
        const preferences = { uiLanguage: locale === 'fr-FR' ? 'fr' : 'en', theme: spec.theme }
        await step(
          'preferences',
          () =>
            page.evaluate(async (preferences) => {
              const current = await window.api.settings.get()
              if (
                current.uiLanguage !== preferences.uiLanguage ||
                current.theme !== preferences.theme
              ) {
                await window.api.settings.set(preferences)
              }
            }, preferences),
          30000
        )
        await step(
          'language-ready',
          () =>
            awaitPublicationCaptureCondition(
              'language-ready',
              () => page.evaluate(async () => (await window.api.settings.get()).uiLanguage),
              (language) => language === preferences.uiLanguage,
              30000
            ),
          35000
        )
        await step(
          'viewport',
          async () => {
            const cdp = await page.context().newCDPSession(page)
            await cdp.send(
              'Emulation.setDeviceMetricsOverride',
              platform === 'macos'
                ? { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }
                : { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }
            )
          },
          15000
        )
        await step(
          'codex-runtime-ready',
          async () => {
            const readiness = await awaitPublicationCaptureCondition(
              'codex-runtime-ready',
              () =>
                page.evaluate(async () => {
                  const readiness = await window.api.pegolotti.codexReadiness()
                  await window.publicationCaptureCodexReadiness(readiness)
                  return readiness
                }),
              (readiness) => readiness.runtime.state === 'ready',
              120000
            )
            if (spec.mode !== 'capture-owned') {
              assert.equal(
                readiness.account,
                'not_signed_in',
                'A fresh publication profile must not reuse a Codex account'
              )
            }
          },
          125000
        )
        await step(
          'extensions-ready',
          () =>
            awaitPublicationCaptureCondition(
              'extensions-ready',
              () => page.evaluate(() => window.api.pegolotti.commercialExtensions()),
              (modules) =>
                ['stocks', 'recipes', 'pos'].every((id) =>
                  modules.some((module) => module.id === id && module.status === 'active')
                ) && modules.every((module) => module.status === 'active'),
              30000
            ),
          35000
        )
        await step(
          'recipe-api-ready',
          () =>
            awaitPublicationCaptureCondition(
              'recipe-api-ready',
              () =>
                page.evaluate(async () => {
                  const { activeProfileId: profileId } = await window.api.orcaProfiles.list()
                  try {
                    return (
                      (await window.api.pegolotti.recipeArchive.recipes({ profileId, limit: 1 }))
                        .status === 'historical'
                    )
                  } catch (error) {
                    if (String(error).includes('Activez cette extension')) {
                      return false
                    }
                    throw error
                  }
                }),
              (ready) => ready === true,
              30000
            ),
          35000
        )
      }
      await start()
      if (spec.mode !== 'capture-owned') {
        await close('preparation-close')
        await start()
      }
      run.businessPreflight = await step(
        'business-preflight',
        () => readPublicationBusinessPreflight(page, spec.mode !== 'capture-owned'),
        45000
      )
      if (spec.mode !== 'capture-owned') {
        run.seed = await step(
          'business-seed',
          () => seedPublicationBusiness(page, locale, spec.recipeImportFile, run.businessPreflight),
          90000
        )
        if (spec.channel === 'mac-app-store') {
          await step(
            'write-seed',
            () => publicationSandboxSeed(application, spec, ownership, run.seed),
            30000
          )
          await close('seed-close')
          run.sandboxBootstrapLaunches += 1
          run.supplierSeed = await step(
            'supplier-seed-transfer',
            () => seedSandboxPublicationSupplier(spec, ownership),
            240000
          )
          if (spec.mode !== 'seed-only') {
            await start()
          }
        } else {
          await step('write-seed', () =>
            writeFile(
              join(ownership.profilePath, 'publication-seed.json'),
              JSON.stringify(run.seed),
              { flag: 'wx', mode: 0o600 }
            )
          )
        }
      } else {
        run.seed = await step(
          'read-seed',
          () =>
            spec.channel === 'mac-app-store'
              ? publicationSandboxSeed(application, spec, ownership)
              : readFile(join(ownership.profilePath, 'publication-seed.json'), 'utf8').then(
                  JSON.parse
                ),
          30000
        )
      }
      if (spec.mode === 'seed-only') {
        run.status =
          spec.channel === 'mac-app-store'
            ? 'seeded-app-closed-after-offline-supplier-import'
            : 'seeded-app-closed-before-offline-supplier-import'
      } else {
        const result = await step(
          'capture-scenes',
          () => capturePublicationScenes(application, page, spec, locale, directory),
          120000
        )
        report.screenshots[`${platform}/${locale}`] = result.assets
        run.pending = result.pending
        run.supplemental = result.supplemental
        run.businessCounts = Object.fromEntries(
          ['factures', 'catalogue', 'magasin', 'stocks', 'recettes'].map((key) => [
            key,
            result.facts[key].length
          ])
        )
        const csv = await step(
          'csv-generation',
          () => qualifyPublicationCsv(page, run.seed.profileId),
          30000
        )
        await writeFile(join(directory, 'sandbox-report.csv'), csv.csv, { mode: 0o600 })
        run.checks.csv = { status: 'generated', scope: csv.scope, ticketCount: csv.ticketCount }
        run.checks.recipePdfStaging = run.seed.recipeImport ?? {
          status: 'not-run',
          reason: 'No fictional one-page PDF was supplied'
        }
        run.checks.rendererErrors = rendererErrors
        assert.deepEqual(rendererErrors, [], 'The renderer reported an uncaught error')
        await step('final-hidden-check', () => assertPublicationHidden(application), 30000)
        run.status = 'captured-unreviewed'
      }
    } catch (error) {
      failure = error
      run.status = 'failed'
      run.error = error instanceof Error ? error.message : String(error)
      report.status = 'failed'
      await phases.persist()
      if (page && !page.isClosed() && !closeAttempted) {
        try {
          run.diagnostics = await step(
            'failure-diagnostics',
            async () => {
              const diagnosticDirectory = join(spec.outputDirectory, 'diagnostics', locale)
              await mkdir(diagnosticDirectory, { recursive: true, mode: 0o700 })
              const snapshotPath = join(diagnosticDirectory, 'failed-surface.json')
              const screenshotPath = join(diagnosticDirectory, 'failed-surface.png')
              const diagnostic = await page.evaluate(async () => ({
                alerts: [...document.querySelectorAll('[role="alert"]')].map(
                  (element) => element.textContent
                ),
                headings: [...document.querySelectorAll('main h1')].map(
                  (element) => element.textContent
                ),
                snapshot: await window.api.pegolotti.snapshot(),
                modules: await window.api.pegolotti.commercialExtensions(),
                codexReadiness: await window.api.pegolotti.codexReadiness()
              }))
              await writeFile(snapshotPath, JSON.stringify(diagnostic, null, 2), { mode: 0o600 })
              await assertPublicationHidden(application)
              await writeFile(
                screenshotPath,
                await page.screenshot({ fullPage: false, animations: 'disabled' }),
                { mode: 0o600 }
              )
              return { snapshotPath, screenshotPath }
            },
            30000
          )
        } catch (diagnosticError) {
          run.diagnosticError =
            diagnosticError instanceof Error ? diagnosticError.message : String(diagnosticError)
        }
      }
    } finally {
      await phases.persist()
      if (application && !closeAttempted) {
        try {
          await close('final-close')
        } catch (closeError) {
          failure ??= closeError
          run.closeError = closeError instanceof Error ? closeError.message : String(closeError)
          run.status = 'failed'
          report.status = 'failed'
        }
      }
      await phases.persist()
    }
    if (failure) {
      throw failure
    }
  }
  report.completedAt = new Date().toISOString()
  await phases.persist()
  return { reportPath, report }
}

async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--help') {
    console.log('node capture-store-publication.mjs --spec=/absolute/capture-spec.json')
    return
  }
  assert(process.argv.length === 3 && process.argv[2].startsWith('--spec='))
  console.log(
    JSON.stringify({
      event: 'pegolotti-store-capture-phase',
      name: 'read-capture-spec',
      status: 'pending'
    })
  )
  const spec = await awaitPublicationCapturePhase(
    'read-capture-spec',
    () => readCaptureSpec(resolve(process.argv[2].slice('--spec='.length))),
    60000
  )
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
