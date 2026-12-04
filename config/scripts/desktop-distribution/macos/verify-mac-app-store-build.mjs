import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { NODE_RUNTIME_PIN } from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import { MAC_APP_STORE_MINIMUM_SYSTEM_VERSION } from './mac-app-store-minimum-os.cjs'
import { verifyMasCodexModelCatalog } from './mas-codex-model-catalog.cjs'
import { parseMasPlist, validateMasProfile } from './mas-build-environment.mjs'
import { verifyMasPackagePermissions } from './mas-package-permissions.mjs'
import { validateMacAppStoreBuildVersion } from './mac-app-store-build-version.cjs'

const MACHO = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca
])

function command(program, args) {
  const result = runProcessSync({
    program,
    args,
    timeoutMs: 30000,
    maxOutputBytes: 2 * 1024 * 1024
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    const detail = ['/usr/bin/codesign', '/usr/bin/otool'].includes(program)
      ? ` ${JSON.stringify(args)}: ${result.stderr.trim().slice(0, 2000) || `exit ${result.code}, signal ${result.signal}, timed out ${result.timedOut}`}`
      : ''
    throw new Error(`${program} could not verify the signed Mac App Store output${detail}`)
  }
  return result
}

function plist(path) {
  return parseMasPlist(command('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', path]).stdout)
}

function entitlements(path) {
  return parseMasPlist(command('/usr/bin/codesign', ['-d', '--entitlements', ':-', path]).stdout)
}

function versionAtMost(actual, ceiling) {
  const left = actual.split('.').map(Number)
  const right = ceiling.split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference) {
      return difference < 0
    }
  }
  return true
}

function machOFiles(directory, root = realpathSync(directory)) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.name === 'ShipIt') {
      throw new Error('A direct-distribution updater remains in the Store app')
    }
    if (entry.isSymbolicLink()) {
      const target = realpathSync(path)
      if (target !== root && !target.startsWith(`${root}${sep}`)) {
        throw new Error('An application link escapes its signed bundle')
      }
      return []
    }
    if (entry.isDirectory()) {
      return machOFiles(path, root)
    }
    if (!entry.isFile() || lstatSync(path).size < 4) {
      return []
    }
    const descriptor = openSync(path, 'r')
    const header = Buffer.alloc(4)
    try {
      readSync(descriptor, header, 0, 4, 0)
    } finally {
      closeSync(descriptor)
    }
    return MACHO.has(header.readUInt32BE()) ? [path] : []
  })
}

function assertSandbox(data, inherited) {
  if (
    data['com.apple.security.app-sandbox'] !== true ||
    (inherited
      ? data['com.apple.security.inherit'] !== true
      : data['com.apple.security.inherit'] === true) ||
    Object.keys(data).some((key) => /(?:automation\.apple-events|temporary-exception)/.test(key))
  ) {
    throw new Error('Signed sandbox entitlements differ from the Store edition policy')
  }
}

export function inspectMacAppStoreNativeDependencies({ files, root }) {
  let maximumDependencyMinimumSystemVersion = '0.0'
  const dependencies = files.map((file) => {
    const build = command('/usr/bin/xcrun', ['vtool', '-show-build', file]).stdout
    const platformMinimumVersions = [
      ...build.matchAll(/\bplatform\s+(\w+)\s+minos\s+(\d+(?:\.\d+){1,2})/g)
    ].map((match) => ({ platform: match[1], minimumSystemVersion: match[2] }))
    for (const match of build.matchAll(
      /LC_VERSION_MIN_MACOSX\s+cmdsize\s+\d+\s+version\s+(\d+(?:\.\d+){1,2})/g
    )) {
      platformMinimumVersions.push({ platform: 'MACOS', minimumSystemVersion: match[1] })
    }
    let minimumSystemVersion = null
    for (const { platform, minimumSystemVersion: floor } of platformMinimumVersions) {
      if (platform !== 'MACOS') {
        continue
      }
      if (!minimumSystemVersion || !versionAtMost(floor, minimumSystemVersion)) {
        minimumSystemVersion = floor
      }
      if (!versionAtMost(floor, maximumDependencyMinimumSystemVersion)) {
        maximumDependencyMinimumSystemVersion = floor
      }
    }
    const platforms = [...new Set(platformMinimumVersions.map((entry) => entry.platform))]
    return {
      path: relative(root, file).split(sep).join('/'),
      minimumSystemVersion,
      platforms,
      platformMinimumVersions
    }
  })
  return { maximumDependencyMinimumSystemVersion, dependencies }
}

export function verifyMacAppStoreNativeCompatibility({ appPath, reportPath }) {
  const app = resolve(appPath)
  const info = plist(join(app, 'Contents/Info.plist'))
  const files = machOFiles(app)
  if (!files.length) {
    throw new Error('The Store application contains no native executable')
  }
  const nativeCompatibility = {
    declaredMinimumSystemVersion: info.LSMinimumSystemVersion,
    ...inspectMacAppStoreNativeDependencies({ files, root: app })
  }
  if (reportPath) {
    writeFileSync(reportPath, JSON.stringify(nativeCompatibility))
  }
  const incompatible = nativeCompatibility.dependencies.filter(
    (dependency) =>
      !dependency.platformMinimumVersions.length ||
      (dependency.minimumSystemVersion &&
        !versionAtMost(dependency.minimumSystemVersion, info.LSMinimumSystemVersion ?? '0'))
  )
  if (incompatible.length) {
    const error = new Error(
      `Native dependencies exceed declared macOS ${info.LSMinimumSystemVersion}: ${incompatible.map((dependency) => `${dependency.path} requires ${dependency.minimumSystemVersion ?? 'an unknown version'} (${dependency.platforms.join(', ')})`).join('; ')}`
    )
    error.nativeCompatibility = nativeCompatibility
    throw error
  }
  return { files, ...nativeCompatibility }
}

function verifyMacSandboxBuild(
  {
    appPath,
    expectedTeam,
    development = false,
    expectedIdentity,
    expectedVersion,
    expectedBuildVersion = expectedVersion,
    architecture = process.arch,
    expectedCodexVersion
  },
  developerId
) {
  if (
    process.platform !== 'darwin' ||
    !/^[A-Z0-9]{10}$/.test(expectedTeam ?? '') ||
    !/^[A-Fa-f0-9]{40}$/.test(expectedIdentity ?? '') ||
    !['arm64', 'x64'].includes(architecture)
  ) {
    throw new Error('A Mac, explicit signing team/certificate, and one architecture are required')
  }
  const app = resolve(appPath)
  if (!app.endsWith('.app') || !lstatSync(app).isDirectory() || lstatSync(app).isSymbolicLink()) {
    throw new Error('The signed Store application must be a regular application bundle')
  }
  verifyMasPackagePermissions(app)
  for (const helper of ['simduo/serve-sim-duo-hid', 'simax/serve-sim-ax-settings']) {
    if (existsSync(join(app, 'Contents/Resources/node_modules/serve-sim/dist', helper))) {
      throw new Error('An external iOS Simulator executable remains in the Store app')
    }
  }
  const product = JSON.parse(
    readFileSync(new URL('../../../../resources/pegolotti/product.json', import.meta.url), 'utf8')
  )
  const info = plist(join(app, 'Contents/Info.plist'))
  if (
    info.CFBundleIdentifier !== product.appId ||
    info.CFBundleShortVersionString !== expectedVersion ||
    info.CFBundleVersion !== validateMacAppStoreBuildVersion(expectedBuildVersion) ||
    !/^\d+(?:\.\d+){1,2}$/.test(info.LSMinimumSystemVersion ?? '') ||
    info.LSMinimumSystemVersion !== MAC_APP_STORE_MINIMUM_SYSTEM_VERSION
  ) {
    throw new Error('Store application identity, version, or minimum macOS differs from the build')
  }
  const requirement = `=certificate leaf = H"${expectedIdentity.toUpperCase()}"`
  command('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', requirement, app])
  const signature = command('/usr/bin/codesign', ['-d', '--verbose=4', app]).stderr
  const authority = /^Authority=(.+)$/m.exec(signature)?.[1] ?? ''
  const certificateKind = developerId
    ? /^Developer ID Application:/
    : development
      ? /^(?:Apple Development|Mac Developer):/
      : /^(?:Apple Distribution|3rd Party Mac Developer Application|Mac App Distribution):/
  if (!signature.includes(`TeamIdentifier=${expectedTeam}\n`) || !certificateKind.test(authority)) {
    throw new Error('The Store app has the wrong signing team or certificate type')
  }
  const mainEntitlements = entitlements(app)
  assertSandbox(mainEntitlements, false)
  if (
    !development &&
    (mainEntitlements['com.apple.security.get-task-allow'] === true ||
      mainEntitlements['get-task-allow'] === true)
  ) {
    throw new Error('The App Store distribution app still permits debugger attachment')
  }
  const identifier =
    mainEntitlements['com.apple.application-identifier'] ??
    mainEntitlements['application-identifier']
  if (!developerId && identifier !== `${expectedTeam}.${product.appId}`) {
    throw new Error('The signed application identifier is not the expected Store identity')
  }
  if (developerId) {
    if (
      development ||
      existsSync(join(app, 'Contents/embedded.provisionprofile')) ||
      identifier !== undefined ||
      mainEntitlements['com.apple.developer.team-identifier'] !== undefined ||
      JSON.stringify(mainEntitlements['com.apple.security.application-groups']) !==
        JSON.stringify([`${expectedTeam}.${product.appId}`]) ||
      info.ElectronTeamID !== expectedTeam
    ) {
      throw new Error('The Lite Developer ID app retains Store claims or changed its sandbox group')
    }
  } else {
    validateMasProfile(
      join(app, 'Contents/embedded.provisionprofile'),
      expectedTeam,
      product.appId,
      development,
      { hash: expectedIdentity.toUpperCase() }
    )
  }
  const resources = join(app, 'Contents/Resources')
  for (const forbidden of [
    'app-update.yml',
    'Orca Computer Use.app',
    'orca_shipit_scheduling.node'
  ]) {
    if (existsSync(join(resources, forbidden))) {
      throw new Error('A direct-distribution helper or updater remains in the Store app')
    }
  }
  if (existsSync(join(app, 'Contents/Helpers/Orca Agents.app'))) {
    throw new Error('A persistent terminal helper remains in the Store app')
  }
  const distribution = JSON.parse(
    readFileSync(join(resources, 'pegolotti-distribution.json'), 'utf8')
  )
  if (
    distribution.channel !== 'mac-app-store' ||
    distribution.externalUpdates !== false ||
    distribution.architecture !== architecture
  ) {
    throw new Error('The signed Store distribution marker is invalid')
  }
  const runtimeVersions = {}
  for (const [directory, version, executables] of [
    ['node-runtime', NODE_RUNTIME_PIN.version, ['bin/node']],
    [
      'codex-runtime',
      expectedCodexVersion,
      ['bin/codex', 'bin/codex-code-mode-host', 'codex-path/rg']
    ]
  ]) {
    const root = join(resources, directory)
    const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
    if (
      !version ||
      manifest.schemaVersion !== 1 ||
      manifest.version !== version ||
      manifest.platform !== 'darwin' ||
      manifest.arch !== architecture
    ) {
      throw new Error(
        'A signed bundled runtime does not match the prepared version and architecture'
      )
    }
    for (const executable of executables) {
      const file = lstatSync(join(root, executable))
      if (!file.isFile() || file.isSymbolicLink() || !file.size || !(file.mode & 0o111)) {
        throw new Error('A signed bundled runtime executable is missing')
      }
    }
    runtimeVersions[directory] = manifest.version
  }
  const codexModelCatalog = verifyMasCodexModelCatalog(
    join(resources, 'codex-runtime'),
    expectedCodexVersion
  )
  const { files, ...nativeCompatibility } = verifyMacAppStoreNativeCompatibility({ appPath: app })
  for (const file of files) {
    const path = relative(resources, file).split(sep).join('/')
    const remoteArch = /(?:^ripgrep|^orcad-template\/targets)\/darwin-(arm64|x64)\//.exec(path)?.[1]
    const expectedArch = remoteArch ?? architecture
    const slices = command('/usr/bin/lipo', ['-archs', file]).stdout.trim().split(/\s+/)
    if (!slices.includes(expectedArch === 'x64' ? 'x86_64' : 'arm64')) {
      throw new Error('A native binary has the wrong target architecture')
    }
    command('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, file])
    if (developerId) {
      const signed = command('/usr/bin/codesign', ['-d', '--verbose=4', file]).stderr
      const flags = /\bflags=0x([a-f0-9]+)/i.exec(signed)?.[1]
      if (!flags || !(Number.parseInt(flags, 16) & 0x10000) || !/^Timestamp=/m.test(signed)) {
        throw new Error('A Lite executable lacks hardened runtime or a secure timestamp')
      }
    }
    if (
      /\bEXECUTE\b/.test(command('/usr/bin/otool', ['-m', '-hv', file]).stdout) &&
      file !== join(app, 'Contents/MacOS', info.CFBundleExecutable)
    ) {
      assertSandbox(entitlements(file), true)
    }
  }
  return {
    status: developerId ? 'ready-for-notarization' : 'ready-for-sandbox-test',
    appVersion: expectedVersion,
    buildVersion: info.CFBundleVersion,
    architecture,
    teamId: expectedTeam,
    checkedMachOFiles: files.length,
    nativeCompatibility,
    runtimeVersions,
    codexModelCatalog,
    checks: {
      signature: 'passed',
      provisioning: developerId
        ? 'not-required-for-unrestricted-developer-id-entitlements'
        : 'passed',
      entitlements: 'passed',
      nativeCompatibility: 'passed',
      packagePermissions: 'passed',
      simulatorExecutablesAbsent: 'passed',
      externalUpdaterAbsent: 'passed',
      sandboxRuntimeTest: 'not-run',
      appReview: 'not-submitted'
    }
  }
}

export function verifyMacAppStoreBuild(options) {
  return verifyMacSandboxBuild(options, false)
}

export function verifyMacLiteSideloadBuild(options) {
  return verifyMacSandboxBuild(options, true)
}
