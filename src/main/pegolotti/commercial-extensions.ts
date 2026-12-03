import { realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  releasedCommercialExtensions as released,
  type ReleaseModule
} from './commercial-extension-releases'
import {
  PEGOLOTTI_COMMERCIAL_EXTENSION_IDS,
  type PegolottiCommercialExtension,
  type PegolottiCommercialExtensionId
} from '../../shared/pegolotti-commercial-extensions'
import { hashPluginTree } from '../plugins/artifacts/plugin-content-hash'
import {
  getUserPluginsDir,
  type ValidDiscoveredPlugin
} from '../plugins/discovery/plugin-discovery'
import { readPluginInstallProvenance } from '../plugins/installation/plugin-install-provenance'
import {
  installBundledPlugin,
  installPluginFromLocalPath
} from '../plugins/installation/plugin-install'
import type { PluginService } from '../plugins/plugin-service'
import { officialCommercialExtensionSource } from './commercial-extension-source'
import { isMacAppStoreBuild } from '../../shared/mac-app-store'

async function commercialExtensionStatus(
  plugins: PluginService,
  launchRoot: string,
  id: PegolottiCommercialExtensionId
): Promise<Pick<PegolottiCommercialExtension, 'status' | 'verifiedFingerprint'>> {
  const release = released[id]
  const source = await officialCommercialExtensionSource(launchRoot, id)
  if (
    !source ||
    !plugins.options.isPluginSystemEnabled() ||
    plugins.options.getPluginKillListEntry?.(release.pluginKey)
  ) {
    return { status: 'unavailable' }
  }
  const installed = plugins.findValidPlugin(release.pluginKey)
  if (!installed) {
    return {
      status: plugins.getDiscovered().some(({ pluginKey }) => pluginKey === release.pluginKey)
        ? 'unverified'
        : 'available'
    }
  }
  if (!(await verifiesPublishedModule(plugins, release, source, installed))) {
    return { status: 'unverified' }
  }
  if (plugins.findValidPlugin(release.pluginKey) !== installed) {
    return { status: 'unverified' }
  }
  if (plugins.findApprovedPlugin(release.pluginKey) === installed) {
    return { status: 'active', verifiedFingerprint: installed.consentFingerprint }
  }
  const state = plugins.activationState(installed)
  return {
    status: state === 'approved' ? 'unavailable' : state,
    verifiedFingerprint: installed.consentFingerprint
  }
}

async function verifiesPublishedModule(
  plugins: PluginService,
  release: ReleaseModule,
  source: string,
  installed: ValidDiscoveredPlugin
): Promise<boolean> {
  if (
    installed.isDev ||
    installed.contentHash !== release.contentHash ||
    installed.manifest.version !== release.manifest.version
  ) {
    return false
  }
  const pluginsDir = getUserPluginsDir(plugins.options.userDataPath)
  const pluginDir = join(pluginsDir, release.pluginKey)
  const [pluginsRoot, root, actual, provenance] = await Promise.all([
    realpath(pluginsDir).catch(() => null),
    realpath(pluginDir).catch(() => null),
    realpath(installed.rootDir).catch(() => null),
    readPluginInstallProvenance(pluginDir, release.contentHash)
  ])
  if (
    !pluginsRoot ||
    !root ||
    !actual ||
    relative(pluginsRoot, root) !== release.pluginKey ||
    relative(root, actual) !== release.contentHash ||
    provenance?.pluginKey !== release.pluginKey ||
    provenance.version !== release.manifest.version ||
    provenance.contentHash !== release.contentHash ||
    !(isMacAppStoreBuild
      ? provenance.source.kind === 'bundled' && provenance.source.bundleId === release.pluginKey
      : provenance.source.kind === 'local-path' && relative(source, provenance.source.path) === '')
  ) {
    return false
  }
  const tree = await hashPluginTree(actual)
  return tree.ok && tree.hash === release.contentHash
}

export async function readPegolottiCommercialExtensions(
  plugins: PluginService,
  launchRoot: string
): Promise<PegolottiCommercialExtension[]> {
  await plugins.whenReady()
  return Promise.all(
    PEGOLOTTI_COMMERCIAL_EXTENSION_IDS.map(async (id) => {
      const {
        pluginKey,
        manifest: { name, description, version }
      } = released[id]
      const status = await commercialExtensionStatus(plugins, launchRoot, id)
      return { id, pluginKey, name, description, version, ...status }
    })
  )
}

export async function preparePegolottiCommercialExtensionCheck(
  plugins: PluginService,
  id: PegolottiCommercialExtensionId
): Promise<() => boolean> {
  await plugins.whenReady()
  const key = released[id].pluginKey
  const launchRoot = plugins.options.bundledPluginRoot
  const plugin = plugins.findApprovedPlugin(key)
  if (
    !plugin ||
    !launchRoot ||
    (await commercialExtensionStatus(plugins, launchRoot, id)).status !== 'active'
  ) {
    return () => false
  }
  return () => plugins.findApprovedPlugin(key) === plugin
}

export async function installPegolottiCommercialExtension(
  plugins: PluginService,
  launchRoot: string,
  id: PegolottiCommercialExtensionId,
  assertProfile: () => void
): Promise<string> {
  await plugins.whenReady()
  const source = await officialCommercialExtensionSource(launchRoot, id)
  assertProfile()
  if (!source || !plugins.options.isPluginSystemEnabled()) {
    throw new Error('Cette extension Pegolotti est indisponible dans la version actuelle.')
  }
  const release = released[id]
  const { pluginKey, contentHash } = release
  const previous = plugins.findValidPlugin(pluginKey)
  if (
    previous?.contentHash === contentHash &&
    !(await verifiesPublishedModule(plugins, release, source, previous))
  ) {
    throw new Error('La provenance de l’extension installée diffère. Retire-la avant de continuer.')
  }
  assertProfile()
  const input = {
    pluginsDir: getUserPluginsDir(plugins.options.userDataPath),
    sourcePath: source,
    hostVersion: plugins.options.hostVersion,
    blockedPluginReason: (key: string) =>
      plugins.options.getPluginKillListEntry?.(key)?.reason ?? null
  }
  const result = isMacAppStoreBuild
    ? await installBundledPlugin({
        ...input,
        expectedPluginKey: pluginKey,
        expectedContentHash: contentHash
      })
    : await installPluginFromLocalPath({ ...input, expected: { pluginKey, contentHash } })
  assertProfile()
  if (!result.ok) {
    throw new Error(result.error)
  }
  await plugins.refresh()
  assertProfile()
  return result.pluginKey
}
