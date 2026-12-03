const { join } = require('node:path')
const {
  MICROSOFT_STORE_OUTPUT,
  MICROSOFT_STORE_RESOURCES,
  MICROSOFT_STORE_CONFLICTING_BUILD_FLAGS,
  readMicrosoftStoreBuildSettings,
  inspectMicrosoftStoreBuildEnvironment
} = require('./scripts/desktop-distribution/windows/microsoft-store-build-settings.cjs')

if (process.env.PEGOLOTTI_DISTRIBUTION !== 'microsoft-store') {
  throw new Error('Use build:win:store so all JavaScript targets use the Microsoft Store channel.')
}
const conflictingModes = MICROSOFT_STORE_CONFLICTING_BUILD_FLAGS.filter(
  (name) => process.env[name] === '1'
)
if (conflictingModes.length) {
  throw new Error(
    `Microsoft Store cannot use conflicting distribution modes: ${conflictingModes.join(', ')}.`
  )
}
const settings = readMicrosoftStoreBuildSettings(process.env, require('../package.json').version)
const base = require('./electron-builder.config.cjs')
const { nsis: _nsis, ...desktop } = base
const { azureSignOptions: _azure, signtoolOptions: _signtool, ...windows } = base.win

module.exports = {
  ...desktop,
  extraMetadata: {
    ...base.extraMetadata,
    version: settings.applicationVersion,
    author: 'Syntonomy',
    homepage: 'https://syntonomy.com'
  },
  directories: {
    ...base.directories,
    buildResources: MICROSOFT_STORE_RESOURCES,
    output: MICROSOFT_STORE_OUTPUT
  },
  forceCodeSigning: false,
  publish: null,
  win: {
    ...windows,
    target: [{ target: 'appx', arch: ['x64'] }],
    signExecutable: false,
    requestedExecutionLevel: 'asInvoker',
    fileAssociations: [
      { ext: ['md', 'markdown', 'mdx'], name: 'Markdown', description: 'Markdown Document' },
      { ext: ['csv', 'tsv'], name: 'Tabular', description: 'Tabular Document' }
    ],
    extraResources: windows.extraResources.filter(
      (resource) => resource.to !== 'pegolotti-update/maintenance-install-supervisor.cjs'
    )
  },
  appx: {
    identityName: settings.identityName,
    publisher: settings.publisher,
    publisherDisplayName: settings.publisherDisplayName,
    applicationId: settings.applicationId,
    displayName: base.productName,
    languages: ['fr-FR', 'en-US'],
    capabilities: ['runFullTrust', 'internetClient', 'privateNetworkClientServer', 'microphone'],
    minVersion: '10.0.19041.0',
    setBuildNumber: false,
    electronUpdaterAware: false,
    addAutoLaunchExtension: false,
    artifactName: 'pegolotti-ade-${version}-${arch}-microsoft-store.${ext}'
  },
  beforePack: async (context) => {
    const report = inspectMicrosoftStoreBuildEnvironment()
    if (!report.readyForBuild || context.electronPlatformName !== 'win32') {
      throw new Error(
        [...report.issues, ...report.buildIssues].join('\n') || 'Windows is required.'
      )
    }
    await base.beforePack(context)
  },
  afterPack: async (context) => {
    await base.afterPack(context)
    const { existsSync } = require('node:fs')
    if (existsSync(join(context.appOutDir, 'resources', 'app-update.yml'))) {
      throw new Error('Microsoft Store payload must not contain a direct-distribution update feed.')
    }
  }
}
