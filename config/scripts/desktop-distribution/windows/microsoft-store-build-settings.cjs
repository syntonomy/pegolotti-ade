const { readFileSync } = require('node:fs')
const { resolve, join } = require('node:path')

const MICROSOFT_STORE_PROJECT_ROOT = resolve(__dirname, '../../../..')
const MICROSOFT_STORE_OUTPUT = '.build/pegolotti-microsoft-store.noindex'
const MICROSOFT_STORE_RESOURCES = 'resources/pegolotti/microsoft-store-assets'
const MICROSOFT_STORE_CONFLICTING_BUILD_FLAGS = [
  'PEGOLOTTI_WINDOWS_RELEASE',
  'PEGOLOTTI_MAC_APP_STORE',
  'ORCA_MAC_RELEASE',
  'ORCA_MAC_HOURLY',
  'ORCA_MAC_DAILY',
  'ORCA_MAC_ADHOC',
  'ORCA_WIN_HOURLY',
  'ORCA_WIN_DAILY',
  'ORCA_WIN_ADHOC'
]
const STORE_ASSETS = {
  'StoreLogo.png': [50, 50],
  'Square150x150Logo.png': [150, 150],
  'Square44x44Logo.png': [44, 44],
  'Wide310x150Logo.png': [310, 150]
}

function invalidManifestText(value) {
  return /[<>&'"]/.test(value) || [...value].some((character) => character.charCodeAt(0) < 32)
}

function readMicrosoftStoreBuildSettings(environment = process.env, version) {
  const required = [
    'PEGOLOTTI_MS_STORE_IDENTITY_NAME',
    'PEGOLOTTI_MS_STORE_PUBLISHER',
    'PEGOLOTTI_MS_STORE_PUBLISHER_DISPLAY_NAME'
  ]
  const missing = required.filter((name) => !environment[name]?.trim())
  if (missing.length) {
    throw new Error(`Copy the reserved Partner Center identity into ${missing.join(', ')}.`)
  }
  const identityName = environment.PEGOLOTTI_MS_STORE_IDENTITY_NAME.trim()
  const publisher = environment.PEGOLOTTI_MS_STORE_PUBLISHER.trim()
  const publisherDisplayName = environment.PEGOLOTTI_MS_STORE_PUBLISHER_DISPLAY_NAME.trim()
  const applicationId = environment.PEGOLOTTI_MS_STORE_APPLICATION_ID?.trim() || 'PegolottiADE'
  if (!/^[a-zA-Z0-9.-]{3,50}$/.test(identityName)) {
    throw new Error('PEGOLOTTI_MS_STORE_IDENTITY_NAME must be the exact reserved package name.')
  }
  if (!/^CN=\S.*$/.test(publisher) || invalidManifestText(publisher)) {
    throw new Error(
      'PEGOLOTTI_MS_STORE_PUBLISHER must be the exact Partner Center Publisher (CN=…).'
    )
  }
  if (invalidManifestText(publisherDisplayName)) {
    throw new Error(
      'PEGOLOTTI_MS_STORE_PUBLISHER_DISPLAY_NAME contains unsupported XML characters.'
    )
  }
  if (
    applicationId.length > 64 ||
    !/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/.test(applicationId)
  ) {
    throw new Error('PEGOLOTTI_MS_STORE_APPLICATION_ID must be a valid AppX application ID.')
  }
  const packageVersion = environment.PEGOLOTTI_MS_STORE_VERSION?.trim() || `${version}.0`
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.0$/.test(packageVersion)) {
    throw new Error('Use a stable Microsoft Store version in the form major.minor.patch.0.')
  }
  const parts = packageVersion.split('.').map(Number)
  if (parts[0] === 0 || parts.some((part) => part > 65535)) {
    throw new Error(
      'Store version components must be at most 65535 and the major must be positive.'
    )
  }
  return {
    identityName,
    publisher,
    publisherDisplayName,
    applicationId,
    packageVersion,
    applicationVersion: parts.slice(0, 3).join('.')
  }
}

function inspectMicrosoftStoreBuildEnvironment({
  environment = process.env,
  platform = process.platform,
  root = MICROSOFT_STORE_PROJECT_ROOT
} = {}) {
  const report = {
    configurationReady: false,
    readyForBuild: false,
    channel: 'microsoft-store',
    target: 'appx',
    architecture: 'x64',
    platform,
    issues: [],
    buildIssues: platform === 'win32' ? [] : ['Build the AppX package on a Windows runner.'],
    checks: {},
    submissionChecks: [
      'Confirm the identity matches the reserved app in Partner Center.',
      'Run Windows App Certification Kit and install/update/uninstall checks on Windows.',
      'Provide the Store listing, privacy policy, generative AI declaration and reporting path.'
    ]
  }
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    report.settings = readMicrosoftStoreBuildSettings(environment, pkg.version)
    report.checks.identity = 'provided; Partner Center ownership is not verified locally'
  } catch (error) {
    report.issues.push(error.message)
  }
  for (const [file, [width, height]] of Object.entries(STORE_ASSETS)) {
    try {
      const png = readFileSync(join(root, MICROSOFT_STORE_RESOURCES, 'appx', file))
      if (
        png.length < 24 ||
        png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        png.toString('ascii', 12, 16) !== 'IHDR' ||
        png.readUInt32BE(16) !== width ||
        png.readUInt32BE(20) !== height
      ) {
        throw new Error(`Expected a ${width}×${height} PNG`)
      }
      report.checks[file] = 'passed'
    } catch (error) {
      report.issues.push(`${file}: ${error.message}`)
    }
  }
  report.configurationReady = report.issues.length === 0
  report.readyForBuild = report.configurationReady && report.buildIssues.length === 0
  return report
}

module.exports = {
  MICROSOFT_STORE_PROJECT_ROOT,
  MICROSOFT_STORE_OUTPUT,
  MICROSOFT_STORE_RESOURCES,
  MICROSOFT_STORE_CONFLICTING_BUILD_FLAGS,
  readMicrosoftStoreBuildSettings,
  inspectMicrosoftStoreBuildEnvironment
}
