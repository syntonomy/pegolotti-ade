import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { runProcessSync } from '@orca/process-host'
import { isDirectInvocation } from '../../tool-invocation/script-entry-detection.mjs'
import signMacApp from './sign-mac-app.mjs'
import { parseMasPlist, sha256File } from './mas-build-environment.mjs'
import { deriveMacLiteSideloadEntitlements } from './mac-lite-sideload-entitlements.mjs'
import { prepareMasPackagePermissions } from './mas-package-permissions.mjs'
import { verifyMacAppStorePayloadProofs } from './mac-app-store-payload-proofs.mjs'
import {
  verifyMacAppStoreBuild,
  verifyMacLiteSideloadBuild,
  verifyMacAppStoreNativeCompatibility
} from './verify-mac-app-store-build.mjs'

const root = resolve(import.meta.dirname, '../../../..')
const require = createRequire(import.meta.url)
const plist = require('plist')

function command(program, args, timeoutMs = 30_000, preserveWhitespace = false) {
  const result = runProcessSync({ program, args, timeoutMs, maxOutputBytes: 2 * 1024 * 1024 })
  if (result.code !== 0 || result.signal || result.timedOut) {
    throw new Error(
      `${basename(program)} failed: ${result.stderr.trim().slice(0, 1500) || result.code}`
    )
  }
  return preserveWhitespace ? result.stdout : result.stdout.trim()
}

function entitlements(path) {
  return parseMasPlist(command('/usr/bin/codesign', ['-d', '--entitlements', ':-', path]))
}

function payloadInventory(app, nativeFiles) {
  const native = new Set(nativeFiles.map((file) => relative(app, file)))
  const result = {}
  function visit(path) {
    const name = relative(app, path)
    const stat = lstatSync(path)
    if (
      name.split(sep).includes('_CodeSignature') ||
      basename(path) === 'embedded.provisionprofile' ||
      native.has(name)
    ) {
      return
    }
    if (stat.isSymbolicLink()) {
      const target = realpathSync(path)
      if (!target.startsWith(`${app}${sep}`)) {
        throw new Error('A Lite link escapes its bundle')
      }
      result[name] = { link: readlinkSync(path) }
    } else if (stat.isDirectory()) {
      for (const entry of readdirSync(path).sort()) {
        visit(join(path, entry))
      }
    } else if (stat.isFile() && stat.nlink === 1) {
      result[name] = { sha256: sha256File(path), mode: stat.mode & 0o777 }
    } else {
      throw new Error('A Lite payload entry is not a private regular file')
    }
  }
  visit(app)
  return result
}

function notary(path, profile) {
  console.log(`[lite-sideload] submitting ${basename(path)} to Apple`)
  const report = JSON.parse(
    command(
      '/usr/bin/xcrun',
      [
        'notarytool',
        'submit',
        path,
        '--keychain-profile',
        profile,
        '--wait',
        '--timeout',
        '60m',
        '--output-format',
        'json'
      ],
      65 * 60_000
    )
  )
  if (report.status !== 'Accepted' || !/^[a-f0-9-]{36}$/i.test(report.id ?? '')) {
    throw new Error('Apple did not accept the Lite notarization submission')
  }
  return report
}

export async function buildMacLiteSideload(options) {
  if (process.platform !== 'darwin') {
    throw new Error('Lite Developer ID packaging requires macOS')
  }
  if (command('/usr/bin/git', ['-C', root, 'status', '--porcelain'])) {
    throw new Error('Commit the Lite packaging sources before producing a distributable artifact')
  }
  for (const key of [
    'sourceCommit',
    'sourceIdentity',
    'identity',
    'asarSha256',
    'team',
    'buildVersion',
    'notaryProfile'
  ]) {
    if (!options[key]) {
      throw new Error(`Missing Lite packaging input: ${key}`)
    }
  }
  if (
    !/^[a-f0-9]{40}$/.test(options.sourceCommit) ||
    !/^[a-f0-9]{64}$/.test(options.asarSha256) ||
    !/^[A-Z0-9]{10}$/.test(options.team) ||
    !/^[A-Za-z0-9._-]+$/.test(options.notaryProfile) ||
    ![options.identity, options.sourceIdentity].every((value) => /^[a-f0-9]{40}$/i.test(value))
  ) {
    throw new Error('Lite packaging requires exact source, ASAR, team and certificate identities')
  }
  const commonGit = resolve(
    root,
    command('/usr/bin/git', ['-C', root, 'rev-parse', '--git-common-dir'])
  )
  const output = resolve(options.output)
  if (
    dirname(output) !== realpathSync(join(dirname(commonGit), '.build')) ||
    !output.endsWith('.noindex') ||
    existsSync(output)
  ) {
    throw new Error(
      'Lite output must be a new .noindex directory directly under the repository .build'
    )
  }
  const sourceApp = realpathSync(options.appPath)
  const sourceTree = command('/usr/bin/git', [
    '-C',
    root,
    'rev-parse',
    `${options.sourceCommit}^{tree}`
  ])
  const expectedVersion = JSON.parse(
    command('/usr/bin/git', ['-C', root, 'show', `${options.sourceCommit}:package.json`])
  ).version
  const sourceProduct = command(
    '/usr/bin/git',
    ['-C', root, 'show', `${options.sourceCommit}:resources/pegolotti/product.json`],
    30_000,
    true
  )
  const codexVersion = JSON.parse(
    readFileSync(join(sourceApp, 'Contents/Resources/codex-runtime/manifest.json'), 'utf8')
  ).version
  const validationInput = {
    expectedTeam: options.team,
    expectedVersion,
    expectedBuildVersion: options.buildVersion,
    architecture: process.arch,
    expectedCodexVersion: codexVersion
  }
  console.log('[lite-sideload] verifying the original production Store payload')
  const original = verifyMacAppStoreBuild({
    ...validationInput,
    appPath: sourceApp,
    expectedIdentity: options.sourceIdentity
  })
  if (sha256File(join(sourceApp, 'Contents/Resources/app.asar')) !== options.asarSha256) {
    throw new Error('The original Store ASAR differs from the approved payload')
  }
  mkdirSync(output, { mode: 0o700 })
  const nonce = randomUUID()
  const receiptPath = join(output, 'build-diagnostic.json')
  const report = {
    kind: 'pegolotti-lite-developer-id',
    nonce,
    status: 'preparing',
    sourceCommit: options.sourceCommit,
    packagingSourceCommit: command('/usr/bin/git', ['-C', root, 'rev-parse', 'HEAD']),
    packagingSourceTree: command('/usr/bin/git', ['-C', root, 'rev-parse', 'HEAD^{tree}']),
    sourceTree,
    packagingScriptSha256: sha256File(import.meta.filename),
    appVersion: expectedVersion,
    buildVersion: options.buildVersion,
    architecture: process.arch,
    sourceApp,
    original,
    asarSha256: options.asarSha256,
    externalUpdates: false,
    updateMethod: 'manual',
    appLaunched: false,
    installed: false,
    profileTouched: false,
    startedAt: new Date().toISOString()
  }
  const persist = () => writeFileSync(receiptPath, JSON.stringify(report, null, 2), { mode: 0o600 })
  persist()
  try {
    const sourceRoot = join(output, 'source.noindex')
    mkdirSync(join(sourceRoot, 'resources/pegolotti'), { recursive: true, mode: 0o700 })
    writeFileSync(join(sourceRoot, 'resources/pegolotti/product.json'), sourceProduct, {
      flag: 'wx',
      mode: 0o600
    })
    const proofStage = join(output, 'proofs.noindex')
    mkdirSync(proofStage, { mode: 0o700 })
    report.proofs = verifyMacAppStorePayloadProofs({
      appPath: sourceApp,
      root: sourceRoot,
      sourceCommit: options.sourceCommit,
      stagingDirectory: proofStage
    })
    if (report.proofs.packageVersion !== expectedVersion) {
      throw new Error('The original ASAR package version differs from its source')
    }
    const payload = join(output, 'payload.noindex')
    mkdirSync(payload, { mode: 0o700 })
    const app = join(payload, basename(sourceApp))
    command('/usr/bin/ditto', [sourceApp, app], 5 * 60_000)
    verifyMacAppStoreBuild({
      ...validationInput,
      appPath: app,
      expectedIdentity: options.sourceIdentity
    })
    const { files } = verifyMacAppStoreNativeCompatibility({ appPath: app })
    const before = payloadInventory(app, files)
    const info = parseMasPlist(
      command('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', join(app, 'Contents/Info.plist')])
    )
    const signingDirectory = join(output, 'signing.noindex')
    mkdirSync(signingDirectory, { mode: 0o700 })
    const empty = join(signingDirectory, 'library.plist')
    writeFileSync(empty, plist.build({}), { mode: 0o600, flag: 'wx' })
    const plans = new Map()
    for (const [index, file] of files.entries()) {
      if (!/\bEXECUTE\b/.test(command('/usr/bin/otool', ['-m', '-hv', file]))) {
        continue
      }
      const rights = deriveMacLiteSideloadEntitlements(entitlements(file), {
        team: options.team,
        appId: info.CFBundleIdentifier,
        inherited: file !== join(app, 'Contents/MacOS', info.CFBundleExecutable)
      })
      const path = join(signingDirectory, `${index}.plist`)
      writeFileSync(path, plist.build(rights), { mode: 0o600, flag: 'wx' })
      plans.set(relative(app, file), { path, rights })
    }
    const profiles = []
    function removeProfiles(directory) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) {
          removeProfiles(path)
        } else if (entry.name === 'embedded.provisionprofile') {
          if (!entry.isFile() || lstatSync(path).nlink !== 1) {
            throw new Error('An embedded profile is not privately owned')
          }
          profiles.push({ path: relative(app, path), sha256: sha256File(path) })
          unlinkSync(path)
        }
      }
    }
    removeProfiles(app)
    report.removedStoreProfiles = profiles
    console.log('[lite-sideload] signing the sandboxed copy with Developer ID')
    await signMacApp({
      app,
      platform: 'mas',
      type: 'distribution',
      identity: options.identity,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      optionsForFile: (path) => {
        let executable = path
        if (path.endsWith('.app')) {
          const bundleInfo = parseMasPlist(
            command('/usr/bin/plutil', [
              '-convert',
              'xml1',
              '-o',
              '-',
              join(path, 'Contents/Info.plist')
            ])
          )
          executable = join(path, 'Contents/MacOS', bundleInfo.CFBundleExecutable)
        }
        return {
          entitlements: plans.get(relative(app, executable))?.path ?? empty,
          hardenedRuntime: true
        }
      }
    })
    for (const [file, plan] of plans) {
      if (!isDeepStrictEqual(entitlements(join(app, file)), plan.rights)) {
        throw new Error('Lite signing changed sandbox entitlements')
      }
    }
    if (
      !isDeepStrictEqual(payloadInventory(app, files), before) ||
      sha256File(join(app, 'Contents/Resources/app.asar')) !== options.asarSha256
    ) {
      throw new Error('Lite signing changed the original application payload')
    }
    report.validation = verifyMacLiteSideloadBuild({
      ...validationInput,
      appPath: app,
      expectedIdentity: options.identity
    })
    report.designatedRequirement = command('/usr/bin/codesign', ['-d', '-r-', app])
    const prefix = `pegolotti-ade-lite-${expectedVersion}-build-${options.buildVersion}-${process.arch}`
    const submission = join(output, 'notary-submission.zip')
    command(
      '/usr/bin/ditto',
      ['-c', '-k', '--sequesterRsrc', '--keepParent', app, submission],
      5 * 60_000
    )
    report.appNotarization = notary(submission, options.notaryProfile)
    command('/usr/bin/xcrun', ['stapler', 'staple', app], 5 * 60_000)
    prepareMasPackagePermissions(app)
    command('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
    command('/usr/bin/xcrun', ['stapler', 'validate', app])
    command('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', app])
    const zip = join(output, `${prefix}.zip`)
    command('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip], 5 * 60_000)
    command('/usr/bin/unzip', ['-tqq', zip], 5 * 60_000)
    unlinkSync(submission)
    const dmg = join(output, `${prefix}.dmg`)
    command(
      '/usr/bin/hdiutil',
      ['create', '-volname', 'Pegolotti ADE Lite', '-srcfolder', payload, '-format', 'UDZO', dmg],
      5 * 60_000
    )
    command('/usr/bin/codesign', ['--sign', options.identity, '--timestamp', dmg], 5 * 60_000)
    report.dmgNotarization = notary(dmg, options.notaryProfile)
    command('/usr/bin/xcrun', ['stapler', 'staple', dmg], 5 * 60_000)
    command('/usr/bin/xcrun', ['stapler', 'validate', dmg])
    command('/usr/bin/codesign', ['--verify', '--strict', dmg])
    command('/usr/sbin/spctl', [
      '--assess',
      '--type',
      'open',
      '--context',
      'context:primary-signature',
      '--verbose=2',
      dmg
    ])
    report.validation = verifyMacLiteSideloadBuild({
      ...validationInput,
      appPath: app,
      expectedIdentity: options.identity
    })
    report.artifacts = [zip, dmg].map((path) => ({
      path,
      bytes: lstatSync(path).size,
      sha256: sha256File(path)
    }))
    if (
      command('/usr/bin/git', ['-C', root, 'status', '--porcelain']) ||
      command('/usr/bin/git', ['-C', root, 'rev-parse', 'HEAD']) !== report.packagingSourceCommit
    ) {
      throw new Error('The Lite packaging sources changed during artifact creation')
    }
    report.appPath = app
    report.status = 'signed-notarized-and-stapled'
    report.completedAt = new Date().toISOString()
    persist()
    return report
  } catch (error) {
    report.status = 'failed'
    report.failure = error instanceof Error ? error.message : 'Lite packaging failed'
    persist()
    throw error
  }
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  const { values } = parseArgs({
    options: Object.fromEntries(
      [
        'app',
        'output',
        'source-commit',
        'source-identity',
        'identity',
        'team',
        'asar-sha256',
        'build-version',
        'notary-profile'
      ].map((key) => [key, { type: 'string' }])
    )
  })
  buildMacLiteSideload({
    appPath: values.app,
    output: values.output,
    sourceCommit: values['source-commit'],
    sourceIdentity: values['source-identity'],
    identity: values.identity,
    team: values.team,
    asarSha256: values['asar-sha256'],
    buildVersion: values['build-version'],
    notaryProfile: values['notary-profile']
  })
    .then((report) =>
      console.log(JSON.stringify({ status: report.status, artifacts: report.artifacts }))
    )
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
}
