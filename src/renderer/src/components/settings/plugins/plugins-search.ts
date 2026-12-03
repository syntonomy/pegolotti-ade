import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsSearchEntry } from '../search/settings-search'

export const getPluginsPaneSearchEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('auto.components.settings.plugins.search.title', 'Plugins'),
    description: translate(
      'auto.components.settings.plugins.search.description',
      'Install and manage extensions.'
    ),
    keywords: [
      translate('auto.components.settings.plugins.search.install', 'install plugin'),
      translate('auto.components.settings.plugins.search.permissions', 'plugin permissions'),
      translate('auto.components.settings.plugins.search.logs', 'plugin logs'),
      translate('auto.components.settings.plugins.search.development', 'development plugins'),
      // Why one string: substring search finds mod/mods and extension/extensions alike.
      translate('auto.components.settings.plugins.search.aliases', 'plugins mods extensions')
    ]
  }
])

export function getPluginsSectionPresentation(
  t: Translate = translate,
  isPegolotti = false,
  guided = false
) {
  return {
    title: isPegolotti
      ? t('settings.pegolotti.extensions.title', 'Extensions')
      : t('auto.components.settings.PluginsSettingsSection.title', 'Plugins'),
    badge: guided ? undefined : t('auto.components.settings.PluginsSettingsSection.alpha', 'Alpha'),
    description: guided
      ? translate(
          'pegolotti.extensions.72f543a86617',
          'Open or enable the modules in your Pegolotti workspace.'
        )
      : t(
          'auto.components.settings.PluginsSettingsSection.description',
          'Themes, languages, commands, and more.'
        ),
    searchEntries: getPluginsPaneSearchEntries()
  }
}
