import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(import.meta.url)
const { verifyDistributionBuildProofs } = require('../../../pegolotti-distribution-build.cjs')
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
    for (const key of ['mainEntry', 'compiledOutputDirectory', 'previewPackageRoot']) {
      assert(isAbsolute(spec[key]), `${key} must be absolute`)
      spec[key] = await realpath(spec[key])
    }
    assert(spec.mainEntry.endsWith('.js'))
    assert(isInside(spec.mainEntry, spec.compiledOutputDirectory))
    const { verifyPublicationPreview } = await import('./prepare-store-publication-preview.mjs')
    const preview = await verifyPublicationPreview({
      root: repository,
      outputDirectory: spec.compiledOutputDirectory,
      sourceCommit: spec.sourceCommit,
      architecture: spec.architecture
    })
    assert.equal(spec.previewPackageRoot, preview.packageRoot)
    assert.equal(spec.mainEntry, preview.mainEntry)
    spec.previewProof = preview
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
  if (spec.channel === 'mac-app-store') {
    const { ownSandboxPublicationProfile } = await import('./store-publication-sandbox.mjs')
    return ownSandboxPublicationProfile(spec, locale)
  }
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
      ...(spec.runtimeKind === 'compiled-store-preview' ? [spec.previewPackageRoot] : []),
      `--user-data-dir=${ownership.profilePath}`
    ],
    cwd: repository,
    env: {
      ...env,
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_USER_DATA_PATH: ownership.profilePath,
      ...(spec.runtimeKind === 'compiled-store-preview'
        ? { ORCA_DEV_USER_DATA_PATH: ownership.profilePath }
        : {}),
      PEGOLOTTI_DISTRIBUTION: spec.channel,
      CODEX_HOME: join(ownership.profilePath, '.codex-publication'),
      XDG_CONFIG_HOME: join(ownership.profilePath, '.config'),
      XDG_DATA_HOME: join(ownership.profilePath, '.data'),
      XDG_CACHE_HOME: join(ownership.profilePath, '.cache')
    },
    timeout: 60000
  }
}

export {
  assertPublicationHidden,
  inspectPublicationRuntime
} from './store-publication-runtime-proof.mjs'
