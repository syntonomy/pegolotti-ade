import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { getPluginsDataDir, getUserPluginsDir } from '../plugins/discovery/plugin-discovery'
import {
  installPluginFromLocalPath,
  removeInstalledPlugin
} from '../plugins/installation/plugin-install'
import { PluginService } from '../plugins/plugin-service'
import Database from '../sqlite/sync-database'
import {
  installPegolottiCommercialExtension,
  preparePegolottiCommercialExtensionCheck,
  readPegolottiCommercialExtensions
} from './commercial-extensions'
import {
  initializePegolottiCommercialModules,
  PegolottiCommercialModulesStore
} from './commercial-module-store'
import { initializeRestaurantStoreSchema } from './restaurant-store-schema'

const launchRoot = fileURLToPath(new URL('../../../resources/plugins/launch/', import.meta.url))
const hostVersion = '1.4.265'
const stocksKey = 'local.pegolotti-stocks'
const preparationKey = 'local.pegolotti-preparation'

it('uses native profile consent and leaves the inventory settings after plugin removal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-commercial-extensions-'))
  const database = new Database(join(root, 'restaurant.sqlite'))
  const starter = { consents: {} as Record<string, string>, disabled: [] as string[] }
  const other = { consents: {} as Record<string, string>, disabled: [] as string[] }
  let profile = starter
  const plugins = new PluginService({
    userDataPath: root,
    bundledPluginRoot: launchRoot,
    hostVersion,
    isPluginSystemEnabled: () => true,
    getPluginConsents: () => profile.consents,
    getDisabledPlugins: () => profile.disabled,
    getDevPluginPaths: () => []
  })
  const read = () => readPegolottiCommercialExtensions(plugins, launchRoot)
  const revokeConsent = async (key: string) => {
    delete profile.consents[key]
    await plugins.reconcileActivationState()
  }
  const install = () => installPegolottiCommercialExtension(plugins, launchRoot, 'stocks', () => {})
  try {
    await plugins.initialize()
    expect(await read()).toMatchObject([
      { id: 'stocks', pluginKey: stocksKey, version: '1.0.0', status: 'available' },
      {
        id: 'treasury',
        pluginKey: 'local.pegolotti-tresorerie',
        version: '1.0.0',
        status: 'available'
      },
      {
        id: 'recipes',
        pluginKey: 'local.pegolotti-recettes',
        version: '1.0.0',
        status: 'available'
      },
      {
        id: 'pos',
        pluginKey: 'local.pegolotti-caisse',
        version: '1.0.0',
        status: 'available'
      },
      {
        id: 'preparation',
        pluginKey: preparationKey,
        version: '1.0.0',
        status: 'available'
      },
      {
        id: 'supplier-discovery',
        pluginKey: 'local.pegolotti-nouvelles-offres',
        version: '1.0.0',
        status: 'available'
      },
      {
        id: 'statistics',
        pluginKey: 'local.pegolotti-statistiques',
        version: '1.0.0',
        status: 'available'
      }
    ])
    await expect(install()).resolves.toBe(stocksKey)
    expect((await read())[0]).toMatchObject({ status: 'pending' })
    const installed = plugins.findValidPlugin(stocksKey)
    if (!installed) {
      throw new Error('Missing native installation')
    }
    expect(installed.manifest.contributes.panels).toEqual([])
    starter.consents[stocksKey] = installed.consentFingerprint
    await plugins.reconcileActivationState()
    expect((await read())[0]).toMatchObject({ status: 'active' })
    const canAccessStocks = await preparePegolottiCommercialExtensionCheck(plugins, 'stocks')
    expect(canAccessStocks()).toBe(true)
    profile = other
    await plugins.reconcileActivationState()
    expect((await read())[0]).toMatchObject({ status: 'pending' })
    profile = starter
    starter.disabled = [stocksKey]
    await plugins.reconcileActivationState()
    expect((await read())[0]).toMatchObject({ status: 'disabled' })
    expect(canAccessStocks()).toBe(false)
    starter.disabled = []
    await plugins.reconcileActivationState()
    expect((await read())[0]).toMatchObject({ status: 'active' })

    initializePegolottiCommercialModules(database)
    initializeRestaurantStoreSchema(database)
    const modules = new PegolottiCommercialModulesStore((work) => work(database))
    await modules.saveStorageZones({
      expectedRevision: 0,
      commandId: 'fixture-zone-4',
      zones: [
        {
          id: 'zone-a',
          name: 'Réserve sèche',
          storageRegime: 'ambient',
          unit: 'kg',
          capacity: 78,
          occupied: 12
        }
      ]
    })
    await modules.saveTreasury({
      expectedRevision: 0,
      commandId: 'fixture-treasury-1',
      availableAmount: 380,
      reserveAmount: 75
    })
    await removeInstalledPlugin({
      pluginKey: stocksKey,
      pluginsDir: getUserPluginsDir(root),
      pluginsDataDir: getPluginsDataDir(root),
      beforeRemove: () => revokeConsent(stocksKey)
    })
    await plugins.refresh()
    expect((await read())[0]).toMatchObject({ status: 'available' })
    await expect(install()).resolves.toBe(stocksKey)
    expect((await read())[0]).toMatchObject({ status: 'pending' })
    expect(await modules.readSettings()).toMatchObject({
      stock: { revision: 1, settings: { zones: [{ id: 'zone-a', capacity: 78, occupied: 12 }] } },
      treasury: { revision: 1, settings: { availableAmount: 380, reserveAmount: 75 } }
    })
  } finally {
    await plugins.dispose()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('rejects a same-byte install with a different source and detects tampering behind an approved pointer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-commercial-provenance-'))
  const consents: Record<string, string> = {}
  const plugins = new PluginService({
    userDataPath: root,
    hostVersion,
    isPluginSystemEnabled: () => true,
    getPluginConsents: () => consents,
    getDisabledPlugins: () => [],
    getDevPluginPaths: () => []
  })
  const pluginsDir = getUserPluginsDir(root)
  const source = join(root, 'copy')
  const file = 'orca-plugin.json'
  const read = () => readPegolottiCommercialExtensions(plugins, launchRoot)
  const install = () => installPegolottiCommercialExtension(plugins, launchRoot, 'stocks', () => {})
  try {
    const original = await readFile(
      join(launchRoot, 'pegolotti-commercial', 'stocks', file),
      'utf8'
    )
    await mkdir(source)
    await writeFile(join(source, file), original)
    const copy = await installPluginFromLocalPath({ pluginsDir, sourcePath: source, hostVersion })
    if (!copy.ok) {
      throw new Error(copy.error)
    }
    consents[stocksKey] = copy.consentFingerprint
    await plugins.initialize()
    expect(plugins.findApprovedPlugin(stocksKey)).not.toBeNull()
    expect((await read())[0]).toMatchObject({ status: 'unverified' })
    await expect(install()).rejects.toThrow()

    await removeInstalledPlugin({
      pluginKey: stocksKey,
      pluginsDir,
      pluginsDataDir: getPluginsDataDir(root),
      beforeRemove: () => {
        delete consents[stocksKey]
      }
    })
    await plugins.refresh()
    await expect(install()).resolves.toBe(stocksKey)
    const installed = plugins.findValidPlugin(stocksKey)!
    consents[stocksKey] = installed.consentFingerprint
    await plugins.reconcileActivationState()
    expect((await read())[0]).toMatchObject({ status: 'active' })
    const altered = original.replace('version": "1.0.0', 'version": "1.0.7')
    await writeFile(join(source, file), altered)
    const changed = await installPluginFromLocalPath({
      pluginsDir,
      sourcePath: source,
      hostVersion
    })
    if (!changed.ok) {
      throw new Error(changed.error)
    }
    await plugins.refresh()
    expect(plugins.findApprovedPlugin(stocksKey)).toBeNull()
    expect((await read())[0]).toMatchObject({ status: 'unverified' })
    await expect(install()).resolves.toBe(stocksKey)
    expect((await read())[0]).toMatchObject({ status: 'active' })
    await writeFile(join(installed.rootDir, file), altered)
    expect((await read())[0]).toMatchObject({ status: 'unverified' })
  } finally {
    await plugins.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
