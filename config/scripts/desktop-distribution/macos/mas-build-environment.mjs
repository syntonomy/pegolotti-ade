import { createHash, X509Certificate } from 'node:crypto'
import { createRequire } from 'node:module'
import { closeSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createMasCodexModelCatalog } from './mas-codex-model-catalog.cjs'
import { runProcessSync } from '@orca/process-host'
import {
  NODE_RUNTIME_PIN,
  NODE_RUNTIME_ASSETS
} from '../../../../src/shared/node-runtime/node-runtime-pin.ts'

export const MAS_PROJECT_ROOT = resolve(import.meta.dirname, '../../../..')
export const MAS_WORK_DIRECTORY = join(MAS_PROJECT_ROOT, '.build/pegolotti-mas.noindex')
const require = createRequire(import.meta.url)
const { parse: parsePlist } = require('plist')
const SHA256 = /^[a-f0-9]{64}$/
const APP_CERTIFICATES = {
  development: /^(?:Apple Development|Mac Developer):/,
  distribution: /^(?:Apple Distribution|3rd Party Mac Developer Application|Mac App Distribution):/
}

function command(program, args, input) {
  const result = runProcessSync({
    program,
    args,
    input,
    timeoutMs: 20000,
    maxOutputBytes: 2 * 1024 * 1024
  })
  if (result.code !== 0 || result.timedOut || result.signal) {
    throw new Error(`${program} could not validate the Mac App Store environment`)
  }
  return result.stdout
}

function plist(xml) {
  const normalized = command('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '--', '-'], xml)
  return parsePlist(normalized)
}

export function sha256File(path) {
  const hash = createHash('sha256')
  const descriptor = openSync(path, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    let bytes
    while ((bytes = readSync(descriptor, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytes))
    }
    return hash.digest('hex')
  } finally {
    closeSync(descriptor)
  }
}

function signingIdentities(teamId) {
  const identities = [
    ...command('/usr/bin/security', ['find-identity', '-v']).matchAll(
      /\b([A-Fa-f0-9]{40})\s+"([^"\n]+)"/g
    )
  ]
  const pems =
    command('/usr/bin/security', ['find-certificate', '-a', '-p']).match(
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g
    ) ?? []
  const certificates = pems.map((pem) => new X509Certificate(pem))
  return identities.flatMap(([, hash, name]) => {
    const certificate = certificates.find(
      (candidate) => candidate.fingerprint.replaceAll(':', '') === hash.toUpperCase()
    )
    if (
      !certificate ||
      !certificate.subject.split('\n').includes(`OU=${teamId}`) ||
      new Date(certificate.validTo) <= new Date()
    ) {
      return []
    }
    return [{ hash: hash.toUpperCase(), name }]
  })
}

function validateProfile(path, teamId, appId, development, application) {
  if (!lstatSync(path).isFile()) {
    throw new Error('Provisioning profile must be a regular file')
  }
  const data = plist(command('/usr/bin/security', ['cms', '-D', '-i', path]))
  const entitlements = data.Entitlements ?? {}
  const identifier =
    entitlements['com.apple.application-identifier'] ?? entitlements['application-identifier']
  if (!data.TeamIdentifier?.includes(teamId) || identifier !== `${teamId}.${appId}`) {
    throw new Error('Provisioning profile does not match the signing team and explicit app ID')
  }
  if (!(new Date(data.ExpirationDate) > new Date())) {
    throw new Error('Provisioning profile has expired')
  }
  if (!data.Platform?.some((platform) => ['OSX', 'macOS'].includes(platform))) {
    throw new Error('Provisioning profile is not for macOS')
  }
  // macOS development profiles may omit unrestricted get-task-allow (TN3125).
  if (
    data.ProvisionsAllDevices === true ||
    (!development &&
      (entitlements['com.apple.security.get-task-allow'] === true ||
        entitlements['get-task-allow'] === true ||
        data.ProvisionedDevices?.length))
  ) {
    throw new Error(
      'Provisioning profile is not for the selected development/App Store distribution mode'
    )
  }
  const included = (data.DeveloperCertificates ?? []).some(
    (certificate) =>
      createHash('sha1')
        .update(Buffer.isBuffer(certificate) ? certificate : Buffer.from(certificate, 'base64'))
        .digest('hex')
        .toUpperCase() === application.hash
  )
  if (!included) {
    throw new Error('Provisioning profile does not include the selected signing certificate')
  }
  if (development) {
    const hardware = JSON.parse(
      command('/usr/sbin/system_profiler', ['SPHardwareDataType', '-json'])
    ).SPHardwareDataType?.[0]
    const uuid =
      hardware?.provisioning_UDID ?? (process.arch === 'x64' ? hardware?.platform_UUID : undefined)
    if (!uuid || !data.ProvisionedDevices?.includes(uuid)) {
      throw new Error('The development provisioning profile does not include this Mac')
    }
  }
  return {
    path: resolve(path),
    expires: new Date(data.ExpirationDate).toISOString(),
    uuid: data.UUID
  }
}

async function officialCodexPackage(version, architecture) {
  const response = await fetch(
    `https://api.github.com/repos/openai/codex/releases/tags/rust-v${version}`,
    {
      headers: {
        'User-Agent': 'Pegolotti-Mac-App-Store-preflight',
        Accept: 'application/vnd.github+json'
      },
      signal: AbortSignal.timeout(20000)
    }
  )
  if (!response.ok) {
    throw new Error(`Official Codex release metadata is unavailable (${response.status})`)
  }
  const release = await response.json()
  const name = `codex-package-${architecture === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin.tar.gz`
  const asset = release.assets?.find((candidate) => candidate.name === name)
  const digest = asset?.digest?.replace(/^sha256:/, '')
  if (!asset || !SHA256.test(digest ?? '')) {
    throw new Error('The official Codex package has no verified SHA256 identity')
  }
  return { name, archiveSha256: digest, bytes: asset.size }
}

function noLinks(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) {
      throw new Error('Runtime inputs must contain only regular files and directories')
    }
    if (entry.isDirectory()) {
      noLinks(path)
    }
  }
}

async function runtimeSources(environment, architecture) {
  const codex = resolve(
    environment.PEGOLOTTI_MAS_CODEX_SOURCE ??
      join(homedir(), 'Library/Application Support/Pegolotti ADE/agent-runtimes/codex/0.173.0')
  )
  const receipt = JSON.parse(readFileSync(join(codex, '.install-complete.json'), 'utf8'))
  if (
    !/^\d+\.\d+\.\d+$/.test(receipt.version) ||
    receipt.platform !== 'darwin' ||
    receipt.arch !== architecture
  ) {
    throw new Error(
      'The existing Codex package receipt has the wrong version/platform/architecture'
    )
  }
  const modelCatalog = createMasCodexModelCatalog(receipt.version).provenance
  const official = await officialCodexPackage(receipt.version, architecture)
  if (receipt.releaseId !== official.archiveSha256) {
    throw new Error('The existing Codex receipt does not match the official GitHub package SHA256')
  }
  const executables = ['bin/codex', 'bin/codex-code-mode-host', 'codex-path/rg']
  noLinks(codex)
  for (const executable of executables) {
    const member = receipt.members?.find((item) => item.path === executable)
    const file = lstatSync(join(codex, executable))
    if (!member || !file.isFile() || file.size !== member.bytes || !(file.mode & 0o111)) {
      throw new Error(`The existing Codex package member is invalid: ${executable}`)
    }
  }
  const node = resolve(
    environment.PEGOLOTTI_MAS_NODE_SOURCE ??
      join(
        MAS_PROJECT_ROOT,
        'out/node-runtime-cache',
        `node-v${NODE_RUNTIME_PIN.version}-darwin-${architecture}`,
        'bin/node'
      )
  )
  const pin = NODE_RUNTIME_ASSETS[`darwin-${architecture}`]
  const archive = resolve(
    environment.PEGOLOTTI_MAS_NODE_ARCHIVE_SOURCE ??
      join(MAS_PROJECT_ROOT, 'out/node-runtime-cache', pin.archive)
  )
  if (!lstatSync(archive).isFile() || sha256File(archive) !== pin.archiveSha256) {
    throw new Error(
      'The cached Node archive must match the pinned official SHA256 before its license is packaged'
    )
  }
  const file = lstatSync(node)
  if (
    !file.isFile() ||
    file.size !== pin.executableSize ||
    !(file.mode & 0o111) ||
    sha256File(node) !== pin.executableSha256
  ) {
    throw new Error(
      'The existing Node executable does not match the pinned official SHA256 and size'
    )
  }
  return {
    codex: { directory: codex, version: receipt.version, ...official, executables, modelCatalog },
    node: {
      executable: node,
      version: NODE_RUNTIME_PIN.version,
      sha256: pin.executableSha256,
      archive,
      archiveSha256: pin.archiveSha256,
      licenseMember: `${pin.archive.replace(/\.tar\.gz$/, '')}/LICENSE`
    }
  }
}

export { validateProfile as validateMasProfile, plist as parseMasPlist }

export async function inspectMasBuildEnvironment({
  development = false,
  environment = process.env,
  verifyRuntimes = true
} = {}) {
  const product = JSON.parse(
    readFileSync(join(MAS_PROJECT_ROOT, 'resources/pegolotti/product.json'), 'utf8')
  )
  const report = {
    ready: false,
    development,
    architecture: process.arch,
    teamId: environment.APPLE_TEAM_ID ?? null,
    appId: product.appId,
    issues: [],
    checks: {}
  }
  const issue = (code, message) => report.issues.push({ code, message })
  if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch)) {
    issue('mac-required', 'A supported Mac is required to build the Mac App Store edition')
  }
  if (!/^[A-Z0-9]{10}$/.test(report.teamId ?? '')) {
    issue('team-required', 'Set APPLE_TEAM_ID to the Syntonomy developer team')
  }
  for (const name of ['entitlements.mas.plist', 'entitlements.mas.inherit.plist']) {
    try {
      const data = plist(readFileSync(join(MAS_PROJECT_ROOT, 'resources/build', name), 'utf8'))
      if (
        data['com.apple.security.app-sandbox'] !== true ||
        data['com.apple.security.automation.apple-events'] === true
      ) {
        throw new Error('App Sandbox must be enabled and external Apple Events must be disabled')
      }
      report.checks[name] = 'passed'
    } catch (error) {
      issue('sandbox-invalid', error.message)
    }
  }
  if (process.platform === 'darwin' && report.teamId) {
    try {
      const identities = signingIdentities(report.teamId)
      const mode = development ? 'development' : 'distribution'
      const explicit = environment.PEGOLOTTI_MAS_APPLICATION_IDENTITY?.toUpperCase()
      const application = identities.find(
        (identity) =>
          APP_CERTIFICATES[mode].test(identity.name) && (!explicit || explicit === identity.hash)
      )
      const installer = identities.find((identity) =>
        /^(?:3rd Party Mac Developer Installer|Mac Installer Distribution):/.test(identity.name)
      )
      if (!application) {
        issue(
          'application-certificate-missing',
          `A valid ${development ? 'Apple Development' : 'Apple Distribution'} certificate with its private key is required; Developer ID is for direct distribution`
        )
      }
      if (!development && !installer) {
        issue(
          'installer-certificate-missing',
          'A valid Mac Installer Distribution certificate with its private key is required'
        )
      }
      if (application) {
        report.signing = { application, installer: development ? null : installer }
      }
      const profile = environment.PEGOLOTTI_MAS_PROVISIONING_PROFILE
      if (!profile) {
        issue(
          'provisioning-profile-missing',
          'Set PEGOLOTTI_MAS_PROVISIONING_PROFILE to the matching macOS development/App Store profile'
        )
      } else if (application) {
        report.profile = validateProfile(
          profile,
          report.teamId,
          product.appId,
          development,
          application
        )
      }
    } catch (error) {
      issue('signing-invalid', error.message)
    }
  }
  if (verifyRuntimes) {
    try {
      report.runtimes = await runtimeSources(environment, process.arch)
      report.checks.runtimes = 'passed'
    } catch (error) {
      issue('runtime-inputs-invalid', error.message)
    }
  }
  report.ready = report.issues.length === 0
  return report
}

export function verifyMasBuildProofs(root = MAS_PROJECT_ROOT) {
  const { verifyDistributionBuildProofs } = require('../../../pegolotti-distribution-build.cjs')
  verifyDistributionBuildProofs({ root, channel: 'mac-app-store' })
}
