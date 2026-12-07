#!/usr/bin/env node

import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { runProcess, runProcessSync } from '@orca/process-host'
import {
  inspectMasBuildEnvironment,
  MAS_PROJECT_ROOT,
  MAS_WORK_DIRECTORY,
  sha256File,
  verifyMasBuildProofs
} from './mas-build-environment.mjs'
import { writeMasCodexModelCatalog } from './mas-codex-model-catalog.cjs'
import { resolveMacAppStoreBuildVersion } from './mac-app-store-build-version.cjs'
import { withMasPackagePermissions } from './mas-package-permissions.mjs'
import { verifyMasInstallerPayloadPermissions } from './mas-installer-payload.mjs'

const root = MAS_PROJECT_ROOT
const workspace = MAS_WORK_DIRECTORY
const inputs = join(workspace, 'inputs')
const artifacts = join(workspace, 'artifacts')
const ownerFile = join(workspace, 'owner.json')
const lockFile = join(workspace, '.build.lock')
const args = process.argv.slice(2)
let lock
let success = false

async function run(program, arguments_, env) {
  const result = await runProcess({
    program,
    args: arguments_,
    cwd: root,
    env,
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    throw new Error(`${program} failed while preparing the Mac App Store build`)
  }
}

function acquireWorkspace() {
  if (existsSync(workspace)) {
    if (lstatSync(workspace).isSymbolicLink() || !existsSync(ownerFile)) {
      throw new Error('The MAS workspace contains unowned data; refusing to replace it')
    }
    const owner = JSON.parse(readFileSync(ownerFile, 'utf8'))
    if (owner.project !== root || owner.kind !== 'pegolotti-mac-app-store') {
      throw new Error('The existing MAS workspace belongs to another task')
    }
    const unexpected = readdirSync(workspace).filter(
      (entry) => !['owner.json', '.build.lock', 'build-diagnostic.json'].includes(entry)
    )
    if (unexpected.length) {
      throw new Error(
        'A previous MAS output already exists. Validate and clean that single output before building again'
      )
    }
  } else {
    mkdirSync(workspace, { recursive: true })
    writeFileSync(ownerFile, JSON.stringify({ kind: 'pegolotti-mac-app-store', project: root }))
  }
  lock = openSync(lockFile, 'wx', 0o600)
  writeFileSync(lock, JSON.stringify({ pid: process.pid }))
}

function clone(source, destination) {
  const result = runProcessSync({
    program: '/bin/cp',
    args: ['-cR', source, destination],
    timeoutMs: 120000,
    maxOutputBytes: 8192
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    throw new Error('APFS runtime cloning failed; no duplicate download will be attempted')
  }
}

function writeRuntimeInputs(runtimes) {
  mkdirSync(inputs)
  const codex = join(inputs, 'codex-runtime')
  const node = join(inputs, 'node-runtime')
  const codexMembers = runtimeInventory(runtimes.codex.directory)
  clone(runtimes.codex.directory, codex)
  rmSync(join(codex, '.install-complete.json'))
  if (JSON.stringify(runtimeInventory(codex)) !== JSON.stringify(codexMembers)) {
    throw new Error('Codex input changed while cloning')
  }
  writeMasCodexModelCatalog(codex, runtimes.codex.version)
  mkdirSync(join(node, 'bin'), { recursive: true })
  clone(runtimes.node.executable, join(node, 'bin/node'))
  if (sha256File(join(node, 'bin/node')) !== runtimes.node.sha256) {
    throw new Error('Node input changed while cloning')
  }
  if (sha256File(runtimes.node.archive) !== runtimes.node.archiveSha256) {
    throw new Error('The pinned Node archive changed before license extraction')
  }
  const license = runProcessSync({
    program: '/usr/bin/tar',
    args: ['-xOf', runtimes.node.archive, runtimes.node.licenseMember],
    timeoutMs: 20000,
    maxOutputBytes: 2 * 1024 * 1024
  })
  if (license.code !== 0 || license.timedOut || license.outputTruncated || !license.stdout.trim()) {
    throw new Error('The pinned Node archive did not provide its license')
  }
  writeFileSync(join(node, 'LICENSE'), license.stdout)
  for (const [directory, version] of [
    [codex, runtimes.codex.version],
    [node, runtimes.node.version]
  ]) {
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ schemaVersion: 1, version, platform: 'darwin', arch: process.arch })
    )
  }
  return { codex, node }
}

function runtimeInventory(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      if (entry.name === '.install-complete.json') {
        return []
      }
      const path = join(directory, entry.name)
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        return runtimeInventory(path, name)
      }
      if (!entry.isFile() || entry.isSymbolicLink()) {
        throw new Error('Unexpected nonregular runtime input')
      }
      return [{ path: name, sha256: sha256File(path) }]
    })
}

function collectArtifacts(directory, extension) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error('Unexpected symbolic output outside the application bundle')
    }
    if (entry.name.endsWith(extension)) {
      return [path]
    }
    return entry.isDirectory() && !entry.name.endsWith('.app')
      ? collectArtifacts(path, extension)
      : []
  })
}

try {
  if (args.some((arg) => arg !== '--development')) {
    throw new Error('Only --development is supported')
  }
  const development = args.includes('--development')
  const appVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const buildVersion = resolveMacAppStoreBuildVersion(appVersion)
  const credentials = await inspectMasBuildEnvironment({ development, verifyRuntimes: false })
  if (!credentials.ready) {
    throw new Error(credentials.issues.map((issue) => issue.message).join('\n'))
  }
  const report = await inspectMasBuildEnvironment({ development })
  if (!report.ready) {
    throw new Error(report.issues.map((issue) => issue.message).join('\n'))
  }
  acquireWorkspace()
  const runtimeInputs = writeRuntimeInputs(report.runtimes)
  const env = { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' }
  for (const key of [
    'ORCA_MAC_RELEASE',
    'ORCA_MAC_HOURLY',
    'ORCA_MAC_DAILY',
    'ORCA_MAC_ADHOC',
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'CSC_NAME'
  ]) {
    delete env[key]
  }
  Object.assign(env, {
    PATH: `${dirname(process.execPath)}:${env.PATH ?? ''}`,
    PEGOLOTTI_DISTRIBUTION: 'mac-app-store',
    PEGOLOTTI_MAC_APP_STORE: '1',
    PEGOLOTTI_MAS_DEVELOPMENT: development ? '1' : '0',
    PEGOLOTTI_MAS_BUILD_VERSION: buildVersion,
    APPLE_TEAM_ID: report.teamId,
    PEGOLOTTI_MAS_APPLICATION_IDENTITY: report.signing.application.hash,
    PEGOLOTTI_MAS_PROVISIONING_PROFILE: report.profile.path,
    PEGOLOTTI_MAS_CODEX_RUNTIME: runtimeInputs.codex,
    PEGOLOTTI_MAS_NODE_RUNTIME: runtimeInputs.node
  })
  await run('pnpm', ['run', 'build:packages'], env)
  const remoteEnvironment = { ...env }
  delete remoteEnvironment.PEGOLOTTI_MAC_APP_STORE
  remoteEnvironment.PEGOLOTTI_DISTRIBUTION = 'direct'
  await run('pnpm', ['run', 'build:wsl-guest'], remoteEnvironment)
  await run(process.execPath, ['config/scripts/cli-build/build-cli.mjs'], env)
  await run(
    process.execPath,
    ['config/scripts/cli-build/verify-cli-bin.mjs', '--fix-executable', '--fix-package-json'],
    env
  )
  await run(
    process.execPath,
    ['config/scripts/desktop-build/execution/run-electron-vite-build.mjs'],
    env
  )
  await run('pnpm', ['run', 'build:web-from-renderer'], env)
  await run('pnpm', ['run', 'build:mobile-web'], env)
  verifyMasBuildProofs()
  await run('pnpm', ['run', 'ensure:electron-runtime'], env)
  await withMasPackagePermissions(() =>
    run(
      'pnpm',
      [
        'exec',
        'electron-builder',
        '--config',
        'config/electron-builder.mas.cjs',
        '--mac',
        development ? 'mas-dev' : 'mas',
        `--${process.arch}`,
        '--publish',
        'never',
        `--config.directories.output=${artifacts}`
      ],
      env
    )
  )
  const outputs = collectArtifacts(artifacts, development ? '.app' : '.pkg')
  if (outputs.length !== 1) {
    throw new Error('Expected exactly one validated Mac App Store output')
  }
  const applications = collectArtifacts(artifacts, '.app')
  if (applications.length !== 1) {
    throw new Error('Expected exactly one App Store application bundle for validation')
  }
  const { verifyMacAppStoreBuild } = await import('./verify-mac-app-store-build.mjs')
  const validation = verifyMacAppStoreBuild({
    appPath: applications[0],
    expectedTeam: report.teamId,
    development,
    expectedIdentity: report.signing.application.hash,
    expectedVersion: appVersion,
    expectedBuildVersion: buildVersion,
    architecture: process.arch,
    expectedCodexVersion: report.runtimes.codex.version
  })
  if (development) {
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', outputs[0]], env)
  } else {
    await run('/usr/sbin/pkgutil', ['--check-signature', outputs[0]], env)
    validation.installerPermissions = verifyMasInstallerPayloadPermissions(outputs[0])
    for (const app of collectArtifacts(artifacts, '.app')) {
      rmSync(app, { recursive: true })
    }
  }
  rmSync(inputs, { recursive: true })
  writeFileSync(
    join(workspace, 'build-diagnostic.json'),
    JSON.stringify({
      status: 'built',
      development,
      appVersion,
      buildVersion,
      output: relative(workspace, outputs[0]),
      builtAt: new Date().toISOString(),
      installedApplicationModified: false,
      validation
    })
  )
  success = true
  console.log(`Mac App Store output prepared: ${outputs[0]}`)
} catch (error) {
  console.error(error.message)
  if (lock !== undefined) {
    let nativeCompatibility = error.nativeCompatibility
    if (!nativeCompatibility && existsSync(artifacts)) {
      try {
        const reports = collectArtifacts(artifacts, 'native-compatibility.json')
        if (reports.length === 1) {
          nativeCompatibility = JSON.parse(readFileSync(reports[0], 'utf8'))
        }
      } catch {}
    }
    writeFileSync(
      join(workspace, 'build-diagnostic.json'),
      JSON.stringify({
        status: 'failed',
        message: error.message,
        ...(nativeCompatibility ? { nativeCompatibility } : {}),
        installedApplicationModified: false
      })
    )
  }
  process.exitCode = 1
} finally {
  if (lock !== undefined) {
    if (!success) {
      rmSync(inputs, { recursive: true, force: true })
      rmSync(artifacts, { recursive: true, force: true })
    }
    closeSync(lock)
    unlinkSync(lockFile)
  }
}
