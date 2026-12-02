import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../shared/orca-profiles/constants'
import {
  closeTestStores,
  createStore,
  testState,
  writeDataFile
} from '../persistence/persistence-test-harness'
import { PluginService } from '../plugins/plugin-service'
import { bootstrapPegolottiCommercialExtensions } from './commercial-extension-bootstrap'
import { readPegolottiCommercialExtensions } from './commercial-extensions'

it('installs the released packages, activates new modules and keeps a disabled module off', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-module-bootstrap-'))
  const launchRoot = fileURLToPath(new URL('../../../resources/plugins/launch/', import.meta.url))
  testState.dir = root
  writeDataFile(getDefaultPersistedState(root))
  const store = createStore({ pegolottiDesktop: true })
  const plugins = new PluginService({
    userDataPath: root,
    bundledPluginRoot: launchRoot,
    hostVersion: '1.4.265',
    isPluginSystemEnabled: () => true,
    getPluginConsents: () => store.getSettings().pluginConsents ?? {},
    getDisabledPlugins: () => store.getSettings().disabledPlugins ?? [],
    getDevPluginPaths: () => []
  })
  try {
    await store.updateSettingsAndFlush({ disabledPlugins: ['local.pegolotti-stocks'] })
    await plugins.initialize()
    await bootstrapPegolottiCommercialExtensions(store, plugins, launchRoot, () => true)
    const modules = await readPegolottiCommercialExtensions(plugins, launchRoot)
    expect(modules.map(({ id, status }) => [id, status])).toEqual([
      ['stocks', 'disabled'],
      ['treasury', 'active'],
      ['recipes', 'active'],
      ['pos', 'active'],
      ['preparation', 'active'],
      ['supplier-discovery', 'active'],
      ['statistics', 'active']
    ])
    expect(plugins.findValidPlugin('local.pegolotti-stocks')).not.toBeNull()
    expect(store.getSettings().pluginConsents?.['local.pegolotti-stocks']).toBeUndefined()
    expect(store.getSettings().pluginConsents?.['local.pegolotti-recettes']).toBe(
      plugins.findValidPlugin('local.pegolotti-recettes')?.consentFingerprint
    )
  } finally {
    await plugins.dispose()
    await closeTestStores()
    await rm(root, { recursive: true, force: true })
  }
})
