import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { PluginService } from '../plugins/plugin-service'
import { bootstrapBundledPlugins } from '../plugins/bootstrap/plugin-bundled-bootstrap'
import { getUserPluginsDir } from '../plugins/discovery/plugin-discovery'
import {
  installBundledPlugin,
  installPluginFromLocalPath
} from '../plugins/installation/plugin-install'
import {
  installPegolottiCommercialExtension,
  readPegolottiCommercialExtensions
} from './commercial-extensions'

vi.mock('../../shared/mac-app-store', () => ({ isMacAppStoreBuild: true }))

const launchRoot = fileURLToPath(new URL('../../../resources/plugins/launch/', import.meta.url))

it('keeps the seven shipped business modules activatable through bundled provenance only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-commercial-'))
  const consents: Record<string, string> = {}
  const plugins = new PluginService({
    userDataPath: root,
    bundledPluginRoot: launchRoot,
    hostVersion: '1.4.266',
    isPluginSystemEnabled: () => true,
    getPluginConsents: () => consents,
    getDisabledPlugins: () => [],
    getDevPluginPaths: () => []
  })
  const expected = [
    ['stocks', 'local.pegolotti-stocks'],
    ['treasury', 'local.pegolotti-tresorerie'],
    ['recipes', 'local.pegolotti-recettes'],
    ['pos', 'local.pegolotti-caisse'],
    ['preparation', 'local.pegolotti-preparation'],
    ['supplier-discovery', 'local.pegolotti-nouvelles-offres'],
    ['statistics', 'local.pegolotti-statistiques']
  ] as const
  try {
    await plugins.initialize()
    for (const [id, key] of expected) {
      await expect(
        installPegolottiCommercialExtension(plugins, launchRoot, id, () => {})
      ).resolves.toBe(key)
      const installed = plugins.findValidPlugin(key)
      expect(installed).not.toBeNull()
      consents[key] = installed!.consentFingerprint
    }
    await plugins.reconcileActivationState()
    await bootstrapBundledPlugins({ root: launchRoot, userDataPath: root, hostVersion: '1.4.266' })
    await plugins.refresh()
    const read = () => readPegolottiCommercialExtensions(plugins, launchRoot)
    for (const [id] of expected) {
      expect((await read()).find((extension) => extension.id === id)?.status).toBe('active')
    }

    const sourcePath = join(root, 'altered-module')
    await mkdir(sourcePath)
    const manifest = JSON.parse(
      await readFile(join(launchRoot, 'pegolotti-commercial/stocks/orca-plugin.json'), 'utf8')
    )
    await writeFile(
      join(sourcePath, 'orca-plugin.json'),
      JSON.stringify({ ...manifest, description: 'Unreviewed replacement' })
    )
    const unreviewed = await installBundledPlugin({
      pluginsDir: getUserPluginsDir(root),
      sourcePath,
      hostVersion: '1.4.266',
      expectedPluginKey: 'local.pegolotti-stocks'
    })
    expect(unreviewed.ok).toBe(false)
    const localPath = await installPluginFromLocalPath({
      pluginsDir: getUserPluginsDir(root),
      sourcePath: join(launchRoot, 'pegolotti-commercial/stocks'),
      hostVersion: '1.4.266'
    })
    expect(localPath.ok).toBe(false)
    expect((await read()).find((extension) => extension.id === 'stocks')?.status).toBe('active')
  } finally {
    await plugins.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
