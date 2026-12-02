#!/usr/bin/env node

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { parse } from 'yaml'
import { darwinVersionForMacos } from '../../../src/shared/updater/requirements/macos-darwin-floor.ts'
import { describeProcessFailure } from '../tool-invocation/process-failure-message.mjs'
import { isDirectInvocation } from '../tool-invocation/script-entry-detection.mjs'
import {
  assertUpdateRepository,
  readReleaseArtifacts,
  releaseArguments,
  releaseProduct
} from './pegolotti-release-artifacts.mjs'

function command(program, args, env = process.env) {
  const result = runProcessSync({ program, args, env, timeoutMs: 10 * 60_000 })
  if (result.code !== 0 || result.signal || result.timedOut) {
    throw new Error(`${program} failed: ${describeProcessFailure(result)}`)
  }
  return result
}

function plistValue(app, key) {
  return command('plutil', ['-extract', key, 'raw', join(app, 'Contents/Info.plist')]).stdout.trim()
}

function expectedMacSignature(signature) {
  return (
    signature.includes('Authority=Developer ID Application:') &&
    signature.includes(`TeamIdentifier=${process.env.APPLE_TEAM_ID.trim()}\n`)
  )
}

async function verifyMacBundle(directory, record, product, version, label) {
  const apps = (await readdir(directory, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && entry.name.endsWith('.app')
  )
  if (apps.length !== 1) {
    throw new Error(`${label}: expected one application bundle.`)
  }
  const app = join(directory, apps[0].name)
  const config = parse(await readFile(join(app, 'Contents/Resources/app-update.yml'), 'utf8'))
  assertUpdateRepository(config, product.releaseRepository, label)
  if (
    plistValue(app, 'CFBundleIdentifier') !== product.appId ||
    plistValue(app, 'CFBundleShortVersionString') !== version
  ) {
    throw new Error(`${label}: application identity or version differs from the release.`)
  }
  const floor = darwinVersionForMacos(plistValue(app, 'LSMinimumSystemVersion'))
  if (record.manifest.minimumSystemVersion !== floor) {
    throw new Error(
      `${record.name}: minimumSystemVersion must be Darwin ${floor}. Run gate-mac-update-manifests.mjs first.`
    )
  }
  command('codesign', ['--verify', '--deep', '--strict', app])
  const signature = command('codesign', ['-d', '--verbose=4', app]).stderr
  if (!expectedMacSignature(signature)) {
    throw new Error(`${label}: expected the organization's Developer ID Application signature.`)
  }
  command('xcrun', ['stapler', 'validate', app])
  command('spctl', ['--assess', '--type', 'execute', '--verbose=2', app])
  const executable = join(app, 'Contents/MacOS', plistValue(app, 'CFBundleExecutable'))
  const arch = command('lipo', ['-archs', executable]).stdout.trim()
  const cdhash = signature.match(/^CDHash=(.+)$/m)?.[1]
  if (!cdhash) {
    throw new Error(`${label}: missing application signature identity.`)
  }
  return { arch, cdhash }
}

async function verifyMacArchive(file, record, product, version) {
  const scratch = await mkdtemp(join(tmpdir(), 'pegolotti-release-'))
  const isDiskImage = file.name.endsWith('.dmg')
  const contents = isDiskImage ? join(scratch, 'volume') : scratch
  let mounted = false
  try {
    if (isDiskImage) {
      await mkdir(contents)
      command('hdiutil', [
        'attach',
        '-readonly',
        '-nobrowse',
        '-noautoopen',
        '-mountpoint',
        contents,
        file.path
      ])
      mounted = true
      verifyDiskImageSignature(file.path)
    } else {
      command('ditto', ['-x', '-k', file.path, contents])
    }
    return await verifyMacBundle(contents, record, product, version, file.name)
  } finally {
    if (mounted) {
      command('hdiutil', ['detach', contents])
    }
    await rm(scratch, { recursive: true, force: true })
  }
}

function verifyDiskImageSignature(path) {
  const result = runProcessSync({
    program: 'codesign',
    args: ['-d', '--verbose=4', path],
    timeoutMs: 30_000
  })
  if (result.code !== 0 && result.stderr.includes('code object is not signed at all')) {
    return
  }
  if (result.code !== 0 || !expectedMacSignature(result.stderr)) {
    throw new Error(`Unexpected disk-image signature: ${describeProcessFailure(result)}`)
  }
  command('codesign', ['--verify', '--strict', path])
  command('xcrun', ['stapler', 'validate', path])
  command('spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    '--verbose=2',
    path
  ])
}

async function verifyMac(record, product, version) {
  if (process.platform !== 'darwin') {
    throw new Error('Verify macOS release archives on macOS before publication.')
  }
  if (!/^[A-Z0-9]{10}$/.test(process.env.APPLE_TEAM_ID?.trim() ?? '')) {
    throw new Error(
      'Set APPLE_TEAM_ID to the expected organization signing team before verification.'
    )
  }
  const identities = new Map()
  for (const file of record.files) {
    const { arch, cdhash } = await verifyMacArchive(file, record, product, version)
    const previous = identities.get(arch)
    if (previous && previous.cdhash !== cdhash) {
      throw new Error(`The ZIP and DMG contain different signed ${arch} applications.`)
    }
    identities.set(arch, {
      cdhash,
      extensions: [...(previous?.extensions ?? []), file.name.slice(-4)]
    })
  }
  for (const [arch, identity] of identities) {
    if (!identity.extensions.includes('.zip') || !identity.extensions.includes('.dmg')) {
      throw new Error(`Missing ZIP/DMG pair for ${arch}.`)
    }
  }
}

const WINDOWS_SIGNATURE = String.raw`
$ErrorActionPreference = 'Stop'
foreach ($file in ($env:PEGOLOTTI_RELEASE_FILES | ConvertFrom-Json)) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file
  if ($signature.Status -ne 'Valid') { throw "Invalid signature for $file : $($signature.Status)" }
  $publisher = $signature.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
  if ($publisher -cne $env:PEGOLOTTI_WINDOWS_PUBLISHER) { throw "Unexpected publisher for $file : $publisher" }
  $version = (Get-Item -LiteralPath $file).VersionInfo.ProductVersion
  if ($version -ne $env:PEGOLOTTI_RELEASE_VERSION) { throw "Unexpected version for $file : $version" }
}
`

async function verifyWindows(record, product, directory, version) {
  if (process.platform !== 'win32') {
    throw new Error(
      'Verify Windows release installers on Windows before publication; macOS-only releases do not need Windows.'
    )
  }
  const publisher = process.env.PEGOLOTTI_WINDOWS_PUBLISHER?.trim()
  if (!publisher) {
    throw new Error('Set PEGOLOTTI_WINDOWS_PUBLISHER to the verified legal publisher.')
  }
  const resources = join(directory, 'win-unpacked/resources')
  const config = parse(await readFile(join(resources, 'app-update.yml'), 'utf8'))
  assertUpdateRepository(config, product.releaseRepository, record.name)
  const publishers = Array.isArray(config.publisherName)
    ? config.publisherName
    : [config.publisherName]
  if (publishers.length !== 1 || publishers[0] !== publisher) {
    throw new Error('Windows app-update.yml must enforce the expected signing publisher.')
  }
  const main = join(directory, 'win-unpacked', `${product.windowsExecutable}.exe`)
  command('pwsh', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_SIGNATURE], {
    ...process.env,
    PEGOLOTTI_RELEASE_VERSION: version,
    PEGOLOTTI_RELEASE_FILES: JSON.stringify([
      ...record.files.map((file) => file.path),
      ...(existsSync(main) ? [main] : [])
    ])
  })
}

export async function verifyPegolottiRelease(options) {
  const product = await releaseProduct()
  const artifacts = await readReleaseArtifacts(options)
  for (const record of artifacts.manifests) {
    await (record.platform === 'mac'
      ? verifyMac(record, product, options.version)
      : verifyWindows(record, product, options.directory, options.version))
  }
  return { ...artifacts, repository: product.releaseRepository }
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  try {
    const artifacts = await verifyPegolottiRelease(releaseArguments(process.argv.slice(2)))
    console.log(`Verified ${artifacts.assets.length} release assets for ${artifacts.repository}.`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
