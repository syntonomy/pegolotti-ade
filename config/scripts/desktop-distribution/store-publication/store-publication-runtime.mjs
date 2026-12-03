import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(import.meta.url)
const {
  verifyDistributionBuildProofs,
  CLI_RUNTIME_RESOURCES
} = require('../../../pegolotti-distribution-build.cjs')
export const { _electron } = require('playwright-core')
const markerName = '.pegolotti-publication-owner.json'

export function isInside(path, parent) {
  const rel = relative(parent, path)
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

export async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function readCaptureSpec(path) {
  const spec = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(spec.schemaVersion, 1)
  assert.equal(spec.fictitiousData, true)
  assert(['packaged', 'packaged-development', 'compiled-store-preview'].includes(spec.runtimeKind))
  assert(['mac-app-store', 'microsoft-store'].includes(spec.channel))
  assert(/^[a-f0-9]{40}$/.test(spec.sourceCommit))
  assert(/^\d+\.\d+\.\d+$/.test(spec.version))
  assert(['arm64', 'x64'].includes(spec.architecture))
  assert.equal(process.platform, spec.channel === 'mac-app-store' ? 'darwin' : 'win32')
  for (const key of ['executablePath', 'profilePath', 'outputDirectory']) {
    assert(isAbsolute(spec[key]), `${key} must be absolute`)
    spec[key] = resolve(spec[key])
  }
  assert(spec.profilePath.endsWith('.noindex'), 'An explicitly isolated profile root is required')
  assert(isInside(spec.outputDirectory, join(repository, '.build')))
  assert(spec.outputDirectory.includes('.noindex'))
  assert(!isInside(spec.outputDirectory, spec.profilePath))
  assert(
    ['seed-only', 'seed-and-capture', 'capture-owned'].includes(spec.mode ?? 'seed-and-capture')
  )
  spec.mode ??= 'seed-and-capture'
  spec.theme ??= 'light'
  assert(['light', 'dark'].includes(spec.theme))
  spec.locales ??= ['fr-FR']
  assert(spec.locales.length && spec.locales.every((locale) => ['fr-FR', 'en-US'].includes(locale)))
  assert.equal(new Set(spec.locales).size, spec.locales.length)
  if (spec.runtimeKind === 'compiled-store-preview') {
    assert.equal(spec.channel, 'microsoft-store')
    assert(isAbsolute(spec.mainEntry) && spec.mainEntry.endsWith('.js'))
    assert(isAbsolute(spec.compiledOutputDirectory))
    assert(isInside(spec.mainEntry, spec.compiledOutputDirectory))
    verifyDistributionBuildProofs({
      root: repository,
      channel: spec.channel,
      outputDirectory: spec.compiledOutputDirectory,
      sourceCommit: spec.sourceCommit
    })
  } else {
    assert(isAbsolute(spec.artifactPath) && /^[a-f0-9]{64}$/.test(spec.artifactSha256))
    assert.equal(await sha256(spec.artifactPath), spec.artifactSha256)
  }
  if (spec.recipeImportFile) {
    assert(isInside(resolve(spec.recipeImportFile), join(repository, '.build')))
  }
  return spec
}

export async function ownPublicationProfile(spec, locale) {
  const path = join(spec.profilePath, `${locale}.noindex`)
  const marker = join(path, markerName)
  if (spec.mode === 'capture-owned') {
    const previous = JSON.parse(await readFile(marker, 'utf8'))
    assert.equal(previous.kind, 'pegolotti-store-publication')
    assert.equal(previous.sourceCommit, spec.sourceCommit)
    assert.equal(previous.channel, spec.channel)
    assert.equal(previous.locale, locale)
    assert.equal(await realpath(path), previous.profilePath)
    return previous
  }
  await mkdir(spec.profilePath, { recursive: true, mode: 0o700 })
  await mkdir(path, { mode: 0o700 })
  const ownership = {
    kind: 'pegolotti-store-publication',
    nonce: randomUUID(),
    sourceCommit: spec.sourceCommit,
    channel: spec.channel,
    locale,
    profilePath: await realpath(path),
    fictitiousData: true
  }
  await writeFile(marker, `${JSON.stringify(ownership, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  return ownership
}

export function publicationLaunchOptions(spec, ownership) {
  const allowed =
    /^(?:PATH|HOME|USER|USERPROFILE|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|LANG|LC_ALL)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)))
  return {
    executablePath: spec.executablePath,
    args: [
      ...(spec.runtimeKind === 'compiled-store-preview' ? [spec.mainEntry] : []),
      `--user-data-dir=${ownership.profilePath}`
    ],
    cwd: repository,
    env: {
      ...env,
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_USER_DATA_PATH: ownership.profilePath,
      PEGOLOTTI_DISTRIBUTION: spec.channel,
      CODEX_HOME: join(ownership.profilePath, '.codex-publication'),
      XDG_CONFIG_HOME: join(ownership.profilePath, '.config'),
      XDG_DATA_HOME: join(ownership.profilePath, '.data'),
      XDG_CACHE_HOME: join(ownership.profilePath, '.cache')
    },
    timeout: 60000
  }
}

export async function assertPublicationHidden(application) {
  const windows = await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      visible: window.isVisible(),
      focused: window.isFocused()
    }))
  )
  assert(windows.length && windows.every((window) => !window.visible && !window.focused))
}

export async function inspectPublicationRuntime(application, spec, ownership) {
  const runtime = await application.evaluate(
    ({ app }, { spec, ownership, runtimeResources }) => {
      const fs = process.getBuiltinModule('fs')
      const path = process.getBuiltinModule('path')
      const crypto = process.getBuiltinModule('crypto')
      if (fs.realpathSync(app.getPath('userData')) !== ownership.profilePath) {
        throw new Error('The application is using an unowned profile')
      }
      if (process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
        throw new Error('Background launch is required')
      }
      let mainEntry
      if (spec.runtimeKind === 'compiled-store-preview') {
        mainEntry = spec.mainEntry
        if (path.resolve(process.argv[1]) !== path.resolve(mainEntry)) {
          throw new Error('The preview did not start its verified Store entry')
        }
      } else {
        const metadata = JSON.parse(
          fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')
        )
        mainEntry = path.resolve(app.getAppPath(), metadata.main)
      }
      const output = path.dirname(path.dirname(mainEntry))
      const proofs = {}
      for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
        const directory = path.join(output, target)
        const proof = JSON.parse(
          fs.readFileSync(path.join(directory, 'pegolotti-distribution-build.json'), 'utf8')
        )
        if (
          proof.schemaVersion !== 1 ||
          proof.target !== target ||
          proof.sourceCommit !== spec.sourceCommit ||
          proof.distribution !== spec.channel ||
          !Object.keys(proof.files).length
        ) {
          throw new Error('The running application has mixed or stale distribution proofs')
        }
        const javascriptFiles = (directory, prefix = '') =>
          fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
            const file = prefix ? `${prefix}/${entry.name}` : entry.name
            return entry.isDirectory()
              ? javascriptFiles(path.join(directory, entry.name), file)
              : /\.(?:c?js|mjs)$/.test(file)
                ? [file]
                : []
          })
        if (
          JSON.stringify(javascriptFiles(directory).sort()) !==
          JSON.stringify(Object.keys(proof.files).sort())
        ) {
          throw new Error('The running JavaScript inventory differs from its Store proof')
        }
        for (const [file, hash] of Object.entries(proof.files)) {
          if (
            file.split('/').some((part) => !part || part === '..' || part === '.') ||
            file.includes('\\') ||
            path.isAbsolute(file)
          ) {
            throw new Error('An unsafe distribution proof path was found')
          }
          const actual = crypto
            .createHash('sha256')
            .update(fs.readFileSync(path.join(directory, file)))
            .digest('hex')
          if (actual !== hash) {
            throw new Error('The running application differs from its distribution proof')
          }
        }
        if (target === 'cli') {
          if (
            !proof.resources ||
            JSON.stringify(Object.keys(proof.resources).sort()) !==
              JSON.stringify([...runtimeResources].sort())
          ) {
            throw new Error('The running CLI resource inventory differs from its Store proof')
          }
          for (const file of runtimeResources) {
            const hash = crypto
              .createHash('sha256')
              .update(fs.readFileSync(path.join(path.dirname(output), file)))
              .digest('hex')
            if (proof.resources[file] !== hash) {
              throw new Error('The running CLI resource differs from its Store proof')
            }
          }
        }
        proofs[target] = crypto.createHash('sha256').update(JSON.stringify(proof)).digest('hex')
      }
      return {
        version: app.getVersion(),
        packaged: app.isPackaged,
        mas: process.mas === true,
        windowsStore: process.windowsStore === true,
        architecture: process.arch,
        platform: process.platform,
        proofs
      }
    },
    { spec, ownership, runtimeResources: CLI_RUNTIME_RESOURCES }
  )
  assert.equal(runtime.architecture, spec.architecture)
  if (spec.runtimeKind !== 'compiled-store-preview') {
    assert.equal(runtime.packaged, true)
    assert.equal(runtime.version, spec.version)
  }
  if (spec.channel === 'mac-app-store') {
    assert.equal(runtime.mas, true)
  }
  if (spec.runtimeKind === 'packaged' && spec.channel === 'microsoft-store') {
    assert.equal(runtime.windowsStore, true)
  }
  await assertPublicationHidden(application)
  return runtime
}
