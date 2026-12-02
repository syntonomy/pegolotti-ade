import posManifest from '../../../resources/plugins/launch/pegolotti-commercial/pos/orca-plugin.json'
import preparationManifest from '../../../resources/plugins/launch/pegolotti-commercial/preparation/orca-plugin.json'
import recipesManifest from '../../../resources/plugins/launch/pegolotti-commercial/recipes/orca-plugin.json'
import statisticsManifest from '../../../resources/plugins/launch/pegolotti-commercial/statistics/orca-plugin.json'
import stocksManifest from '../../../resources/plugins/launch/pegolotti-commercial/stocks/orca-plugin.json'
import supplierDiscoveryManifest from '../../../resources/plugins/launch/pegolotti-commercial/supplier-discovery/orca-plugin.json'
import treasuryManifest from '../../../resources/plugins/launch/pegolotti-commercial/treasury/orca-plugin.json'
import {
  PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS,
  type PegolottiCommercialExtension,
  type PegolottiCommercialExtensionId
} from '../../shared/pegolotti-commercial-extensions'

export type ReleaseModule = {
  pluginKey: string
  manifest: Pick<PegolottiCommercialExtension, 'name' | 'description' | 'version'>
  contentHash: string
}

export const releasedCommercialExtensions = {
  stocks: {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS.stocks,
    manifest: stocksManifest,
    contentHash: '74b2898c07ed8bb73fcb8e7d6718c8a207448ac60643c8ed9cfe93aaf74764b2'
  },
  treasury: {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS.treasury,
    manifest: treasuryManifest,
    contentHash: '438acf70d5ae6d84ebf9ef1565d15128fc3e358a888465c3297b03f9e042cddb'
  },
  recipes: {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS.recipes,
    manifest: recipesManifest,
    contentHash: 'f821016ca7f62be0079578559d105eb0d227427f8950ec594136e5229e406432'
  },
  pos: {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS.pos,
    manifest: posManifest,
    contentHash: '591d60301611e2f4b64257f6284b0ed50831d2cfb015687d242d1c6984d5c064'
  },
  preparation: {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS.preparation,
    manifest: preparationManifest,
    contentHash: 'b50dea52ae8e70cb8ee8bf52bfe009ab9cb2b8c89ab14d2c0769974209997f44'
  },
  'supplier-discovery': {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS['supplier-discovery'],
    manifest: supplierDiscoveryManifest,
    contentHash: '80302c81cfacb5e9d5b593d285abfae986508c5ec5a0ed10a2049742bd1ec140'
  },
  statistics: {
    pluginKey: PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS.statistics,
    manifest: statisticsManifest,
    contentHash: '1e89a575d83406aa68b4df97302b86c4b2b00c948d5a5b755cf3bcd44d14350d'
  }
} satisfies Record<PegolottiCommercialExtensionId, ReleaseModule>
