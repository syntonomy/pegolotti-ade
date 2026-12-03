const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { lstatSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const CHANNELS = new Set(['direct', 'mac-app-store', 'microsoft-store'])
const DISTRIBUTION_BUILD_PROOF = 'pegolotti-distribution-build.json'
const SHA256 = /^[a-f0-9]{64}$/

function resolveDistributionChannel(environment = process.env) {
  const channel =
    environment.PEGOLOTTI_DISTRIBUTION ??
    (environment.PEGOLOTTI_MAC_APP_STORE === '1' ? 'mac-app-store' : 'direct')
  if (!CHANNELS.has(channel)) {
    throw new Error(`Unknown PEGOLOTTI_DISTRIBUTION: ${channel}`)
  }
  if (environment.PEGOLOTTI_MAC_APP_STORE === '1' && channel !== 'mac-app-store') {
    throw new Error('PEGOLOTTI_MAC_APP_STORE conflicts with PEGOLOTTI_DISTRIBUTION')
  }
  return channel
}

function distributionOutputDirectory(root = process.cwd(), channel = resolveDistributionChannel()) {
  if (!CHANNELS.has(channel)) {
    throw new Error(`Unknown distribution channel: ${channel}`)
  }
  return channel === 'direct'
    ? join(root, 'out')
    : join(root, '.build', 'pegolotti-distributions.noindex', channel, 'out')
}

function sha256File(path) {
  if (!lstatSync(path).isFile()) {
    throw new Error(`Distribution build input must be a regular file: ${path}`)
  }
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function writeDistributionBuildProof({ directory, target, sourceCommit, channel, files }) {
  writeFileSync(
    join(directory, DISTRIBUTION_BUILD_PROOF),
    JSON.stringify({
      schemaVersion: 1,
      target,
      sourceCommit,
      distribution: channel,
      files: Object.fromEntries(files.map((file) => [file, sha256File(join(directory, file))]))
    })
  )
}

function javascriptOutputFiles(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      return javascriptOutputFiles(join(directory, entry.name), file)
    }
    return /\.(?:c?js|mjs)$/.test(file) ? [file] : []
  })
}

function verifyDistributionBuildProofs({
  root = resolve(__dirname, '..'),
  channel = resolveDistributionChannel(),
  outputDirectory = distributionOutputDirectory(root, channel),
  sourceCommit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    timeout: 5000
  }).trim()
} = {}) {
  for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
    const directory = join(outputDirectory, target)
    let proof
    try {
      proof = JSON.parse(readFileSync(join(directory, DISTRIBUTION_BUILD_PROOF), 'utf8'))
    } catch {
      throw new Error(`Rebuild the ${target} JavaScript for distribution ${channel}`)
    }
    if (
      proof.schemaVersion !== 1 ||
      proof.target !== target ||
      proof.sourceCommit !== sourceCommit ||
      proof.distribution !== channel ||
      !proof.files ||
      typeof proof.files !== 'object' ||
      Array.isArray(proof.files) ||
      !Object.keys(proof.files).length
    ) {
      throw new Error(`The compiled ${target} JavaScript is not a current ${channel} build`)
    }
    const listedFiles = Object.keys(proof.files).sort()
    const actualFiles = javascriptOutputFiles(directory).sort()
    if (JSON.stringify(listedFiles) !== JSON.stringify(actualFiles)) {
      throw new Error(
        `The compiled ${target} JavaScript inventory differs from its ${channel} build proof`
      )
    }
    for (const [file, hash] of Object.entries(proof.files)) {
      if (
        file.includes('\\') ||
        file.startsWith('/') ||
        /^[A-Za-z]:/.test(file) ||
        file.split('/').some((part) => !part || part === '..' || part === '.') ||
        typeof hash !== 'string' ||
        !SHA256.test(hash) ||
        sha256File(join(directory, file)) !== hash
      ) {
        throw new Error(`The compiled ${target} payload differs from its ${channel} build proof`)
      }
    }
  }
}

function assertDistributionPackagingTarget(channel, electronPlatformName, targets = []) {
  const names = targets.map((target) => (typeof target === 'string' ? target : target.name))
  const microsoftStore = names.some((name) => name === 'appx' || name === 'msix')
  if (
    (channel === 'mac-app-store' && electronPlatformName !== 'mas') ||
    (electronPlatformName === 'mas' && channel !== 'mac-app-store') ||
    (channel === 'microsoft-store' && (electronPlatformName !== 'win32' || !microsoftStore)) ||
    (microsoftStore && channel !== 'microsoft-store')
  ) {
    throw new Error(
      `Distribution ${channel} cannot package ${electronPlatformName}/${names.join(',')}`
    )
  }
}

module.exports = {
  DISTRIBUTION_BUILD_PROOF,
  resolveDistributionChannel,
  distributionOutputDirectory,
  writeDistributionBuildProof,
  javascriptOutputFiles,
  verifyDistributionBuildProofs,
  assertDistributionPackagingTarget
}
