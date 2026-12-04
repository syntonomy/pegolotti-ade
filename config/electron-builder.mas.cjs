const { join, resolve } = require('node:path')

const { resolveDistributionChannel } = require('./pegolotti-distribution-build.cjs')

if (resolveDistributionChannel() !== 'mac-app-store') {
  throw new Error('Use build:mac:store so all JavaScript targets use the Mac App Store policy')
}

const base = require('./electron-builder.config.cjs')
const product = require('../resources/pegolotti/product.json')
const {
  resolveMacAppStoreBuildVersion
} = require('./scripts/desktop-distribution/macos/mac-app-store-build-version.cjs')
const {
  MAC_APP_STORE_MINIMUM_SYSTEM_VERSION
} = require('./scripts/desktop-distribution/macos/mac-app-store-minimum-os.cjs')
const development = process.env.PEGOLOTTI_MAS_DEVELOPMENT === '1'
const profile = process.env.PEGOLOTTI_MAS_PROVISIONING_PROFILE
const identity = process.env.PEGOLOTTI_MAS_APPLICATION_IDENTITY
const codexRuntime = process.env.PEGOLOTTI_MAS_CODEX_RUNTIME
const nodeRuntime = process.env.PEGOLOTTI_MAS_NODE_RUNTIME

if (
  !/^[A-Z0-9]{10}$/.test(process.env.APPLE_TEAM_ID ?? '') ||
  !profile ||
  !identity ||
  !codexRuntime ||
  !nodeRuntime
) {
  throw new Error(
    'Mac App Store signing profile and bundled Codex/Node runtimes must be verified first'
  )
}

const omittedResources = new Set(['Orca Computer Use.app'])
const extraResources = base.mac.extraResources
  .filter((resource) => !omittedResources.has(resource.to))
  .map((resource) =>
    resource.to === 'node_modules/serve-sim'
      ? {
          ...resource,
          filter: [
            ...(resource.filter ?? ['**/*']),
            '!dist/simduo/serve-sim-duo-hid',
            '!dist/simax/serve-sim-ax-settings'
          ]
        }
      : resource
  )

module.exports = {
  ...base,
  buildVersion: resolveMacAppStoreBuildVersion(require('../package.json').version),
  extraMetadata: { ...base.extraMetadata, author: 'Syntonomy', homepage: 'https://syntonomy.com' },
  directories: { ...base.directories, output: '.build/pegolotti-mas.noindex' },
  forceCodeSigning: true,
  publish: null,
  mac: {
    ...base.mac,
    target: [{ target: development ? 'mas-dev' : 'mas', arch: [process.arch] }],
    category: 'public.app-category.business',
    minimumSystemVersion: MAC_APP_STORE_MINIMUM_SYSTEM_VERSION,
    identity: process.env.APPLE_TEAM_ID,
    sign: resolve(__dirname, './scripts/desktop-distribution/macos/sign-mac-app.mjs'),
    signIgnore: base.mac.signIgnore,
    notarize: false,
    hardenedRuntime: false,
    entitlements: 'resources/build/entitlements.mas.plist',
    entitlementsInherit: 'resources/build/entitlements.mas.inherit.plist',
    artifactName: 'pegolotti-ade-${version}-${arch}-app-store.${ext}',
    extraResources: [
      ...extraResources,
      { from: codexRuntime, to: 'codex-runtime', filter: ['**/*', '!.install-complete.json'] },
      { from: nodeRuntime, to: 'node-runtime', filter: ['**/*', '!.install-complete.json'] }
    ],
    extendInfo: {
      CFBundleDevelopmentRegion: base.mac.extendInfo.CFBundleDevelopmentRegion,
      CFBundleLocalizations: base.mac.extendInfo.CFBundleLocalizations,
      NSCameraUsageDescription:
        'Pegolotti ADE utilise la caméra lorsque vous l’activez pour une action et autorisez cet accès.',
      NSBluetoothAlwaysUsageDescription:
        'Pegolotti ADE accède aux appareils Bluetooth lorsque vous demandez une action et autorisez cet accès.',
      NSBluetoothPeripheralUsageDescription:
        'Pegolotti ADE accède aux appareils Bluetooth lorsque vous demandez une action et autorisez cet accès.',
      NSAudioCaptureUsageDescription:
        'Pegolotti ADE capture le son du Mac lorsque vous lancez une capture audio et autorisez cet accès.',
      NSMicrophoneUsageDescription:
        'Pegolotti ADE utilise le microphone lorsque vous activez une fonction vocale et autorisez cet accès.',
      NSLocalNetworkUsageDescription:
        'Pegolotti ADE accède au réseau local pour utiliser les services que vous choisissez et autorisez.',
      NSBonjourServices: base.mac.extendInfo.NSBonjourServices,
      NSHumanReadableCopyright: `Copyright ${new Date().getFullYear()} ${product.author ?? 'Syntonomy'}`
    }
  },
  mas: {
    type: 'distribution',
    identity: process.env.APPLE_TEAM_ID,
    provisioningProfile: profile,
    entitlements: 'resources/build/entitlements.mas.plist',
    entitlementsInherit: 'resources/build/entitlements.mas.inherit.plist',
    hardenedRuntime: false,
    notarize: false
  },
  masDev: {
    type: 'development',
    identity,
    provisioningProfile: profile
  },
  beforePack: async (context) => {
    if (context.electronPlatformName !== 'mas') {
      throw new Error('The App Store configuration only accepts the MAS Electron distribution')
    }
    const { verifyMasBuildProofs } =
      await import('./scripts/desktop-distribution/macos/mas-build-environment.mjs')
    verifyMasBuildProofs()
    await base.beforePack(context)
  },
  afterPack: async (context) => {
    if (context.electronPlatformName !== 'mas') {
      throw new Error('The App Store configuration only accepts the MAS Electron distribution')
    }
    const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
    const { verifyMacAppStoreNativeCompatibility } =
      await import('./scripts/desktop-distribution/macos/verify-mac-app-store-build.mjs')
    const compatibility = {
      appPath: app,
      reportPath: join(context.appOutDir, 'native-compatibility.json')
    }
    verifyMacAppStoreNativeCompatibility(compatibility)
    await base.afterPack(context)
    verifyMacAppStoreNativeCompatibility(compatibility)
    const resources = join(app, 'Contents', 'Resources')
    require('./scripts/desktop-distribution/macos/mas-bundled-runtimes.cjs').finalizeMasBundledRuntimes(
      resources,
      context.arch
    )
  }
}
