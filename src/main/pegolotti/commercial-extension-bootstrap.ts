import type { Store } from '../persistence/loading-store/store'
import { applyPluginConsent } from '../plugins/activation/plugin-enablement'
import { approveBundledContentPlugins } from '../plugins/bootstrap/plugin-bundled-approval'
import type { PluginService } from '../plugins/plugin-service'
import {
  normalizePluginConsents,
  normalizePluginIdList
} from '../../shared/plugins/approval/plugin-consent-state'
import {
  installPegolottiCommercialExtension,
  readPegolottiCommercialExtensions
} from './commercial-extensions'

/** Publishes the data packages shipped by ADE through the native immutable installer. */
export async function bootstrapPegolottiCommercialExtensions(
  store: Store,
  plugins: PluginService,
  launchRoot: string,
  isCurrent: () => boolean
): Promise<void> {
  const canPublish = () => isCurrent() && plugins.options.isPluginSystemEnabled()
  if (!canPublish()) {
    return
  }
  const released = await readPegolottiCommercialExtensions(plugins, launchRoot)
  for (const { id, status } of released) {
    if (!canPublish()) {
      return
    }
    if (status === 'available') {
      try {
        await installPegolottiCommercialExtension(plugins, launchRoot, id, () => {
          if (!canPublish()) {
            throw new Error('Le profil Pegolotti a changé.')
          }
        })
      } catch (error) {
        console.warn(`[plugins] failed to publish Pegolotti ${id}:`, error)
      }
    }
  }
  const extensions = await readPegolottiCommercialExtensions(plugins, launchRoot)
  const verified = new Map(
    extensions
      .filter(({ status }) => status === 'pending' || status === 'active')
      .map(({ pluginKey, verifiedFingerprint }) => [pluginKey, verifiedFingerprint])
  )
  const findVerifiedPlugin = (pluginKey: string) => {
    if (!canPublish()) {
      return null
    }
    const plugin = plugins.findValidPlugin(pluginKey)
    return plugin && verified.get(pluginKey) === plugin.consentFingerprint ? plugin : null
  }
  await approveBundledContentPlugins({
    pluginKeys: [...verified.keys()],
    readConsentState: () => {
      const settings = store.getSettings()
      return {
        consents: normalizePluginConsents(settings.pluginConsents),
        disabledPlugins: normalizePluginIdList(settings.disabledPlugins)
      }
    },
    findValidPlugin: findVerifiedPlugin,
    approve: (pluginKey, reviewedFingerprint) =>
      applyPluginConsent({
        store,
        pluginService: plugins,
        pluginKey,
        reviewedFingerprint,
        decision: 'approve',
        stillEligible: () =>
          Boolean(findVerifiedPlugin(pluginKey)) &&
          !normalizePluginIdList(store.getSettings().disabledPlugins).includes(pluginKey)
      })
  })
}
