const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync
} = require('node:fs')
const { dirname, join, resolve } = require('node:path')

const CHANNELS = new Set(['direct', 'mac-app-store', 'microsoft-store'])
const DISTRIBUTION_BUILD_PROOF = 'pegolotti-distribution-build.json'
const SHA256 = /^[a-f0-9]{64}$/
const CLI_RUNTIME_RESOURCES = ['resources/pegolotti/product.json']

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

function resolveDistributionDesktopProduct({
  root = resolve(__dirname, '..'),
  channel = resolveDistributionChannel(),
  platform = process.platform
} = {}) {
  const product = JSON.parse(readFileSync(join(root, 'resources/pegolotti/product.json'), 'utf8'))
  return channel === 'direct' && platform === 'darwin'
    ? {
        ...product,
        name: 'Pegolotti ADE Direct',
        displayName: 'Pegolotti ADE Direct',
        profileDirectoryName: product.name,
        keychainName: product.name,
        appId: 'com.pegolotti.ade.direct',
        protocol: 'pegolotti-ade-direct',
        releaseUpdates: false,
        automaticUpdatesByDefault: false
      }
    : product
}

function distributionBuildDefines(options = {}) {
  const channel = options.channel ?? resolveDistributionChannel()
  return {
    PEGOLOTTI_DISTRIBUTION: JSON.stringify(channel),
    PEGOLOTTI_DESKTOP_PRODUCT: JSON.stringify(
      resolveDistributionDesktopProduct({ ...options, channel })
    )
  }
}

function sha256File(path) {
  if (!lstatSync(path).isFile()) {
    throw new Error(`Distribution build input must be a regular file: ${path}`)
  }
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function prepareDistributionCliResources({ root, outputDirectory }) {
  for (const file of CLI_RUNTIME_RESOURCES) {
    const source = resolve(root, file)
    const destination = resolve(outputDirectory, '..', file)
    sha256File(source)
    if (source !== destination) {
      mkdirSync(dirname(destination), { recursive: true })
      copyFileSync(source, destination)
    }
  }
}

function writeDistributionBuildProof({ directory, target, sourceCommit, channel, files, root }) {
  writeFileSync(
    join(directory, DISTRIBUTION_BUILD_PROOF),
    JSON.stringify({
      schemaVersion: 1,
      target,
      sourceCommit,
      distribution: channel,
      ...(channel === 'direct'
        ? { desktopProduct: resolveDistributionDesktopProduct({ root, channel }) }
        : {}),
      files: Object.fromEntries(files.map((file) => [file, sha256File(join(directory, file))])),
      ...(target === 'cli'
        ? {
            resources: Object.fromEntries(
              CLI_RUNTIME_RESOURCES.map((file) => [
                file,
                sha256File(resolve(directory, '../..', file))
              ])
            )
          }
        : {})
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
    if (
      channel === 'direct' &&
      JSON.stringify(proof.desktopProduct) !==
        JSON.stringify(resolveDistributionDesktopProduct({ root, channel }))
    ) {
      throw new Error(`The compiled ${target} JavaScript targets another desktop identity`)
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
    if (target === 'cli') {
      if (
        !proof.resources ||
        JSON.stringify(Object.keys(proof.resources).sort()) !==
          JSON.stringify([...CLI_RUNTIME_RESOURCES].sort())
      ) {
        throw new Error('The compiled CLI runtime resources differ from their build proof')
      }
      for (const file of CLI_RUNTIME_RESOURCES) {
        const hash = proof.resources[file]
        try {
          if (
            typeof hash !== 'string' ||
            !SHA256.test(hash) ||
            sha256File(resolve(outputDirectory, '..', file)) !== hash ||
            sha256File(resolve(root, file)) !== hash
          ) {
            throw new Error('Runtime resource changed')
          }
        } catch {
          throw new Error(`The compiled CLI runtime resource differs from its source: ${file}`)
        }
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

// The installed app marks its agents' commands (PEGOLOTTI_INSTALLED_APP_AGENT_ENV); they never rebuild it.
function assertNotInstalledAppAgent(env = process.env) {
  if ((env.PEGOLOTTI_INSTALLED_APP_AGENT ?? '') !== '') {
    throw new Error(
      'An agent of the installed Pegolotti app cannot package Pegolotti. Report that an app correction is needed instead.'
    )
  }
}

module.exports = {
  DISTRIBUTION_BUILD_PROOF,
  CLI_RUNTIME_RESOURCES,
  resolveDistributionChannel,
  resolveDistributionDesktopProduct,
  distributionBuildDefines,
  distributionOutputDirectory,
  prepareDistributionCliResources,
  writeDistributionBuildProof,
  javascriptOutputFiles,
  verifyDistributionBuildProofs,
  assertDistributionPackagingTarget,
  assertNotInstalledAppAgent
}
